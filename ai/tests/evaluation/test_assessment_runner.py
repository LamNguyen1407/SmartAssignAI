"""Lệnh chấm một thư mục bài (m6k Task 2): pipeline thật, sandbox và LLM giả."""

import fcntl
import hashlib
import json
import os
from collections.abc import Callable, Mapping
from dataclasses import fields
from pathlib import Path

import pytest
from assessment_fakes import SAMPLE_CONFIG, reference_run

from evaluation import assessment_runner
from evaluation.assessment_runner import main
from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.sample_assignment import REFERENCE_SOLUTION
from pipelines.assessment.review_types import ReviewInput, ReviewOutcome
from pipelines.llm.types import LlmUnavailable
from pipelines.review.prompt import ASSESSMENT_REVIEW_PROMPT_ID
from runner.models import OutcomeResultView
from runner.sandbox import FakeSandbox, SandboxResult, SandboxRun, SandboxUnavailable
from runner.settings import SandboxSettings, StaticSettings

COMMIT = "a" * 40
SOLUTION = REFERENCE_SOLUTION.read_bytes()
SHA = hashlib.sha256(SOLUTION).hexdigest()


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in (
        "MONGODB_URI",
        "MONGODB_DB",
        "AI_SERVICE_TOKEN",
        "GEMINI_API_KEY",
        "GROQ_API_KEY",
        "ASSESSMENT_LLM_ENABLED",
        "SUBMIT_FILE_MAX_BYTES",
        "LLM_TEMPERATURE",
        "SANDBOX_RUN_TIMEOUT_S",
        "STATIC_MAX_FINDINGS",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(assessment_runner, "commit_label", lambda _folder: COMMIT)


class Bench:
    """Thư mục bài, thư mục kết quả và hai sandbox giả của một lượt chấm."""

    def __init__(self, root: Path) -> None:
        self.submissions = root / "submissions"
        self.submissions.mkdir()
        self.out = root / "out"
        self.config = SAMPLE_CONFIG
        self.sandbox = FakeSandbox(reference_run)
        self.static = FakeSandbox(reference_run, image="static:test")

    def add(self, label: str, source: bytes | None = SOLUTION) -> Path:
        folder = self.submissions / label
        folder.mkdir()
        if source is not None:
            (folder / "charging.cpp").write_bytes(source)
        return folder

    def run(self, review: str | None = None) -> int:
        argv = ["run", "--config", str(self.config), "--submissions", str(self.submissions)]
        argv += ["--out-dir", str(self.out)]
        if review is not None:
            argv += ["--review", review]
        return main(argv, sandbox=self.sandbox, static_sandbox=self.static)

    @property
    def results(self) -> Path:
        return self.out / "results.jsonl"

    def rows(self) -> list[dict]:
        return [json.loads(line) for line in self.results.read_text("utf-8").splitlines()]

    def meta(self) -> dict:
        return json.loads((self.out / "run.json").read_text("utf-8"))


@pytest.fixture
def bench(tmp_path: Path) -> Bench:
    return Bench(tmp_path)


def own_config(folder: Path) -> tuple[Path, dict]:
    """Bản sao của config mẫu ở thư mục khác, trỏ tới fixture bằng đường dẫn tuyệt đối."""
    data = json.loads(SAMPLE_CONFIG.read_text("utf-8"))
    data["starterDir"] = str((SAMPLE_CONFIG.parent / data["starterDir"]).resolve())
    for group in data["groups"]:
        group["directory"] = str((SAMPLE_CONFIG.parent / group["directory"]).resolve())
    path = folder / "config.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path, data


def criteria(row: dict) -> dict[str, dict]:
    return {item["code"]: item for item in row["result"]["criteria"]}


class FakeStep:
    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.inputs: list[ReviewInput] = []

    async def review(self, inp: ReviewInput) -> ReviewOutcome:
        self.inputs.append(inp)
        if self.error is not None:
            raise self.error
        return ReviewOutcome(status="done", reason=None, model="model-answered")


def use_step(monkeypatch: pytest.MonkeyPatch, step: FakeStep) -> None:
    monkeypatch.setattr(assessment_runner, "_review_step", lambda _settings: step)


def set_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "not-a-key")
    monkeypatch.setenv("GROQ_API_KEY", "not-a-key")


def test_grades_every_folder(bench: Bench) -> None:
    bench.add("ref-b")
    bench.add("ref-a")
    (bench.submissions / "notes.txt").write_text("không phải bài", encoding="utf-8")
    assert bench.run() == 0

    rows = bench.rows()
    assert [(row["label"], row["status"], row["error"]) for row in rows] == [
        ("ref-a", "succeeded", None),
        ("ref-b", "succeeded", None),
    ]
    for row in rows:
        assert list(row) == ["label", "status", "error", "durationMs", "fileSha256", "result"]
        assert row["fileSha256"] == {"charging.cpp": SHA}
        assert row["durationMs"] >= 0
        OutcomeResultView.model_validate(row["result"])
        scores = criteria(row)
        assert scores["T1"]["score"] == 1.0
        assert scores["S1"]["score"] == 0.5
        assert scores["R1"]["score"] is None
        assert row["result"]["review"]["status"] == "skipped"
        assert row["result"]["tests"]["memory"]["checked"] is True

    meta = bench.meta()
    assert len(meta.pop("configSha256")) == 64
    assert meta.pop("date")
    settings = meta.pop("settings")
    assert settings["review"] is None
    assert settings["sandbox"]["runTimeoutS"] == 1.0
    assert settings["static"]["maxFindings"] == 50
    assert meta.pop("policy")["maxCodeLines"] == 10
    assert meta == {
        "commit": COMMIT,
        "commitAtEnd": COMMIT,
        "dirty": False,
        "review": "off",
        "models": None,
        "promptVersion": None,
        "sandboxImage": bench.sandbox.image,
        "staticImage": "static:test",
        "sandboxImageId": bench.sandbox.image_id(),
        "staticImageId": bench.static.image_id(),
        "count": 2,
    }


def test_second_run_skips_finished(bench: Bench) -> None:
    bench.add("ref-a")
    bench.add("ref-b")
    assert bench.run() == 0
    runs, before = len(bench.sandbox.runs), bench.results.read_bytes()
    meta = bench.meta()
    assert bench.run() == 0
    assert len(bench.sandbox.runs) == runs
    assert bench.results.read_bytes() == before
    assert bench.meta() == meta


def test_new_folder_is_added_in_label_order(bench: Bench) -> None:
    bench.add("ref-b")
    assert bench.run() == 0
    bench.add("ref-a")
    assert bench.run() == 0
    assert [row["label"] for row in bench.rows()] == ["ref-a", "ref-b"]
    assert bench.meta()["count"] == 2


def test_truncated_last_line_is_retried(bench: Bench) -> None:
    bench.add("ref-a")
    bench.add("ref-b")
    assert bench.run() == 0
    first, second = bench.results.read_bytes().splitlines(keepends=True)
    bench.results.write_bytes(first + second[: len(second) // 2])
    assert bench.run() == 0
    assert [(row["label"], row["status"]) for row in bench.rows()] == [
        ("ref-a", "succeeded"),
        ("ref-b", "succeeded"),
    ]
    assert bench.results.read_bytes().startswith(first)


def failing_for(marker: bytes, error: Exception) -> Callable[..., SandboxResult]:
    def handler(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        if any(marker in data for data in files.values()):
            raise error
        return reference_run(run, files)

    return handler


def test_failed_row_is_replaced(bench: Bench, capsys: pytest.CaptureFixture[str]) -> None:
    bench.add("ref-a")
    bench.add("ref-b", SOLUTION + b"// broken\n")
    bench.add("ref-c")
    good = bench.sandbox
    bench.sandbox = FakeSandbox(failing_for(b"// broken", RuntimeError("private text")))
    assert bench.run() == 1
    failed = bench.rows()[1]
    assert failed == {
        "label": "ref-b",
        "status": "failed",
        "error": "internal_error",
        "durationMs": failed["durationMs"],
        "fileSha256": {"charging.cpp": hashlib.sha256(SOLUTION + b"// broken\n").hexdigest()},
        "result": None,
    }
    assert bench.rows()[2]["status"] == "succeeded"
    err = capsys.readouterr().err
    assert "ref-b" in err and "RuntimeError" in err

    bench.sandbox = good
    assert bench.run() == 0
    assert [(row["label"], row["status"]) for row in bench.rows()] == [
        ("ref-a", "succeeded"),
        ("ref-b", "succeeded"),
        ("ref-c", "succeeded"),
    ]


def test_missing_file_is_reported(bench: Bench) -> None:
    bench.add("empty", None)
    folder = bench.add("extra")
    (folder / "notes.md").write_text("file lạ", encoding="utf-8")
    assert bench.run() == 1
    empty, extra = bench.rows()
    assert (empty["status"], empty["error"], empty["result"]) == ("failed", "missing_file", None)
    assert extra["status"] == "succeeded"
    assert not any("notes.md" in path for files in bench.sandbox.staged for path in files)


def test_bad_label_is_reported(bench: Bench) -> None:
    bench.add("bai 1")
    bench.add("ref-a")
    assert bench.run() == 1
    assert [(row["label"], row["error"]) for row in bench.rows()] == [
        ("bai 1", "invalid_label"),
        ("ref-a", None),
    ]


def test_renamed_folder_leaves_no_failed_row(bench: Bench) -> None:
    bench.add("bai 1").rename(bench.submissions / "tam 1")
    assert bench.run() == 1
    (bench.submissions / "tam 1").rename(bench.submissions / "bai-1")
    assert bench.run() == 0
    assert [row["label"] for row in bench.rows()] == ["bai-1"]


def test_changed_config_refuses_to_mix(
    bench: Bench, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    bench.add("ref-a")
    bench.config, data = own_config(tmp_path)
    assert bench.run() == 0
    before = {path.name: path.read_bytes() for path in bench.out.iterdir()}

    data["outcomeThreshold"] = 0.7
    bench.config.write_text(json.dumps(data), encoding="utf-8")
    assert bench.run() == 2
    assert "configSha256" in capsys.readouterr().err
    assert {path.name: path.read_bytes() for path in bench.out.iterdir()} == before


def test_changed_commit_or_review_refuses_to_mix(
    bench: Bench, monkeypatch: pytest.MonkeyPatch
) -> None:
    bench.add("ref-a")
    assert bench.run() == 0
    before = bench.results.read_bytes()
    assert bench.run("fake") == 2
    monkeypatch.setattr(assessment_runner, "commit_label", lambda _folder: "b" * 40)
    assert bench.run() == 2
    assert bench.results.read_bytes() == before


def test_results_without_run_json_are_not_extended(bench: Bench) -> None:
    bench.add("ref-a")
    assert bench.run() == 0
    (bench.out / "run.json").unlink()
    assert bench.run() == 2


def test_fake_review_fills_levels(bench: Bench) -> None:
    bench.add("ref-a")
    assert bench.run("fake") == 0
    [row] = bench.rows()
    assert row["result"]["review"]["status"] == "done"
    assert row["result"]["review"]["model"].startswith("fake")
    assert criteria(row)["R1"]["aiLevel"] in range(4)


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (LlmUnavailable("quota"), "provider_unavailable"),
        (RuntimeError("private text"), "internal_error"),
    ],
)
def test_failed_review_is_kept_as_failed(
    bench: Bench,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    error: Exception,
    reason: str,
) -> None:
    use_step(monkeypatch, FakeStep(error))
    bench.add("ref-a")
    assert bench.run("fake") == 1
    out, err = capsys.readouterr()
    assert "1 bài, 0 hỏng, 1 nhận xét hỏng" in out
    assert type(error).__name__ in err
    [row] = bench.rows()
    assert row["status"] == "succeeded"
    assert row["result"]["review"]["status"] == "failed"
    assert row["result"]["review"]["reason"] == reason
    for code in ("R1", "R2", "R3"):
        assert criteria(row)[code]["aiLevel"] is None
        assert criteria(row)[code]["score"] is None
    assert criteria(row)["T1"]["score"] == 1.0

    # K2: chạy lại không gọi lại, và vẫn không giả vờ là đã xong tốt.
    step = FakeStep()
    use_step(monkeypatch, step)
    before = bench.results.read_bytes()
    assert bench.run("fake") == 1
    assert step.inputs == []
    assert bench.results.read_bytes() == before


def test_review_reads_only_files_within_the_size_limit(
    bench: Bench, monkeypatch: pytest.MonkeyPatch
) -> None:
    step = FakeStep()
    use_step(monkeypatch, step)
    monkeypatch.setenv("SUBMIT_FILE_MAX_BYTES", str(len(SOLUTION)))
    bench.add("big", SOLUTION + b"\n")
    bench.add("ref-a")
    assert bench.run("fake") == 0
    big, ref = bench.rows()
    assert big["result"]["review"]["reason"] == "no_room_for_code"
    assert ref["result"]["review"]["status"] == "done"
    [inp] = step.inputs
    assert inp.request_id == "ref-a"
    assert inp.files == {"charging.cpp": SOLUTION.decode()}
    assert inp.evidence_lines


def test_real_review_without_keys_exits_2(bench: Bench, capsys: pytest.CaptureFixture[str]) -> None:
    bench.add("ref-a")
    assert bench.run("real") == 2
    err = capsys.readouterr().err
    assert "GEMINI_API_KEY" in err
    assert "MONGODB_URI" not in err
    assert not bench.out.exists()


def test_real_review_refuses_a_dirty_tree(
    bench: Bench, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    set_keys(monkeypatch)
    use_step(monkeypatch, FakeStep())
    label = f"{COMMIT} (cây làm việc có thay đổi chưa commit)"
    monkeypatch.setattr(assessment_runner, "commit_label", lambda _folder: label)
    bench.add("ref-a")
    assert bench.run("real") == 2
    assert label in capsys.readouterr().err
    assert not bench.out.exists()

    assert bench.run("off") == 0
    assert bench.meta()["dirty"] is True


@pytest.mark.parametrize("review", ["real", "fake", "off"])
def test_every_mode_warns_about_identity(
    bench: Bench,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    review: str,
) -> None:
    set_keys(monkeypatch)
    use_step(monkeypatch, FakeStep())
    bench.add("ref-a")
    assert bench.run(review) == 0
    [warning] = [x for x in capsys.readouterr().err.splitlines() if "danh tính" in x]
    for part in ("tên thư mục", "log biên dịch", "repo công khai"):
        assert part in warning


def test_real_run_records_the_routes_and_the_answering_model(
    bench: Bench, monkeypatch: pytest.MonkeyPatch
) -> None:
    set_keys(monkeypatch)
    monkeypatch.setenv("REVIEW_MODEL_PRIMARY", "gemini:model-a")
    monkeypatch.setenv("REVIEW_MODEL_FALLBACK", "groq:model-b")
    use_step(monkeypatch, FakeStep())
    bench.add("ref-a")
    assert bench.run("real") == 0
    assert bench.meta()["models"] == {"primary": "gemini:model-a", "fallback": "groq:model-b"}
    assert "not-a-key" not in (bench.out / "run.json").read_text("utf-8")
    assert bench.rows()[0]["result"]["review"]["model"] == "model-answered"

    monkeypatch.setenv("REVIEW_MODEL_PRIMARY", "gemini:model-c")
    assert bench.run("real") == 2


def test_a_disabled_flag_in_the_shell_is_ignored(
    bench: Bench, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ASSESSMENT_LLM_ENABLED", "false")
    bench.add("ref-a")
    assert bench.run("fake") == 0
    assert bench.rows()[0]["result"]["review"]["status"] == "done"


@pytest.mark.parametrize(
    ("review", "version"), [("fake", ASSESSMENT_REVIEW_PROMPT_ID), ("off", None)]
)
def test_run_json_names_the_prompt_version(bench: Bench, review: str, version: str | None) -> None:
    bench.add("ref-a")
    assert bench.run(review) == 0
    assert bench.meta()["promptVersion"] == version


def test_sandbox_down_stops_the_run(bench: Bench, capsys: pytest.CaptureFixture[str]) -> None:
    bench.add("ref-a")
    bench.sandbox.unavailable = True
    assert bench.run() == 3
    assert f"docker pull {bench.sandbox.image}" in capsys.readouterr().err
    assert not bench.out.exists()


def test_missing_static_image_stops_the_run(
    bench: Bench, capsys: pytest.CaptureFixture[str]
) -> None:
    bench.add("ref-a")
    bench.static.unavailable = True
    assert bench.run() == 3
    assert "docker build -t static:test" in capsys.readouterr().err
    assert not bench.out.exists()


def test_sandbox_lost_midway_keeps_what_is_done(bench: Bench) -> None:
    bench.add("ref-a")
    bench.add("ref-b", SOLUTION + b"// broken\n")
    bench.add("ref-c")
    good = bench.sandbox
    bench.sandbox = FakeSandbox(failing_for(b"// broken", SandboxUnavailable("mất Docker")))
    assert bench.run() == 3
    assert [row["label"] for row in bench.rows()] == ["ref-a"]
    bench.sandbox = good
    assert bench.run() == 0
    assert [row["label"] for row in bench.rows()] == ["ref-a", "ref-b", "ref-c"]


def test_bad_arguments_exit_2(bench: Bench, tmp_path: Path) -> None:
    assert bench.run() == 2  # chưa có thư mục bài nào
    bench.add("ref-a")
    bench.config = tmp_path / "none.json"
    assert bench.run() == 2
    assert not bench.out.exists()


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("LLM_TEMPERATURE", "1.5"),
        ("LLM_THINKING", "high"),
        ("REVIEW_MAX_PROMPT_TOKENS", "1000"),
        ("REVIEW_MAX_CODE_LINES", "50"),
        ("REVIEW_MAX_OUTPUT_TOKENS", "100"),
        ("GROQ_MAX_INPUT_TOKENS", "100"),
        ("SANDBOX_RUN_TIMEOUT_S", "9"),
        ("SUBMIT_FILE_MAX_BYTES", "100"),
        ("CPPCHECK_TIMEOUT_S", "9"),
        ("STATIC_MAX_FINDINGS", "9"),
    ],
)
def test_changed_setting_refuses_to_mix(
    bench: Bench,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    name: str,
    value: str,
) -> None:
    bench.add("ref-a")
    assert bench.run("fake") == 0
    before = {path.name: path.read_bytes() for path in bench.out.iterdir()}
    bench.add("ref-b")
    monkeypatch.setenv(name, value)
    assert bench.run("fake") == 2
    assert "settings" in capsys.readouterr().err
    assert {path.name: path.read_bytes() for path in bench.out.iterdir()} == before


@pytest.mark.parametrize("key", assessment_runner._RESUME_KEYS)
def test_every_resume_key_is_compared(
    bench: Bench, capsys: pytest.CaptureFixture[str], key: str
) -> None:
    bench.add("ref-a")
    assert bench.run("fake") == 0
    (bench.out / "run.json").write_text(json.dumps(bench.meta() | {key: "khác"}), encoding="utf-8")
    assert bench.run("fake") == 2
    assert f"{key}:" in capsys.readouterr().err


def test_the_resume_keys_cover_what_changes_a_grade() -> None:
    assert set(assessment_runner._RESUME_KEYS) == {
        "commit",
        "review",
        "configSha256",
        "models",
        "promptVersion",
        "sandboxImage",
        "staticImage",
        "sandboxImageId",
        "staticImageId",
        "settings",
    }


def test_every_sandbox_setting_is_recorded_or_named_as_unused() -> None:
    """Biến mới phải được xếp vào một trong hai danh sách, không lặng lẽ thiếu trong `run.json`."""
    unused = {"image", "zip_max_bytes", "zip_max_entries", "zip_max_uncompressed_bytes"}
    recorded = set(assessment_runner._SANDBOX_SETTINGS)
    assert recorded == {item.name for item in fields(SandboxSettings)} - unused
    recorded = set(assessment_runner._STATIC_SETTINGS)
    assert recorded == {item.name for item in fields(StaticSettings)} - {"image"}


def test_run_json_has_no_secret(bench: Bench, monkeypatch: pytest.MonkeyPatch) -> None:
    set_keys(monkeypatch)
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "not-a-secret")
    monkeypatch.setenv("MONGODB_URI", "mongodb://private.invalid")
    use_step(monkeypatch, FakeStep())
    bench.add("ref-a")
    assert bench.run("real") == 0
    text = (bench.out / "run.json").read_text("utf-8")
    assert bench.meta()["settings"]["review"]["llmTemperature"] == 0.0
    for private in (
        "not-a-key",
        "not-a-secret",
        "private.invalid",
        "mongodb",
        "serviceToken",
        "ApiKey",
    ):
        assert private not in text


@pytest.mark.parametrize("change", ["edit", "delete"])
def test_changed_submission_refuses_to_resume(
    bench: Bench, capsys: pytest.CaptureFixture[str], change: str
) -> None:
    folder = bench.add("ref-a")
    bench.add("ref-b")
    assert bench.run() == 0
    before = {path.name: path.read_bytes() for path in bench.out.iterdir()}
    if change == "edit":
        (folder / "charging.cpp").write_bytes(b"int main( {")
    else:
        (folder / "charging.cpp").unlink()
        folder.rmdir()
    runs = len(bench.sandbox.runs)
    assert bench.run() == 2
    assert "ref-a" in capsys.readouterr().err
    assert len(bench.sandbox.runs) == runs
    assert {path.name: path.read_bytes() for path in bench.out.iterdir()} == before


def with_own_tests(bench: Bench, root: Path) -> Path:
    """Nhóm test đầu nằm cạnh config, ngoài git; trả về file `expected` của một case."""
    path, data = own_config(root)
    source = FIXTURES_DIR / "sample-tests" / "public-io"
    for item in source.rglob("*"):
        if item.is_file():
            target = root / "tests" / item.relative_to(source)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(item.read_bytes())
    data["groups"][0]["directory"] = "tests"
    path.write_text(json.dumps(data), encoding="utf-8")
    bench.config = path
    return root / "tests" / "cases" / "sample" / "expected"


def test_changed_test_data_refuses_to_mix(
    bench: Bench, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    expected = with_own_tests(bench, tmp_path)
    bench.add("ref-a")
    assert bench.run() == 0
    expected.write_bytes(b"other\n")
    bench.add("ref-b")
    assert bench.run() == 2
    assert "configSha256" in capsys.readouterr().err


def test_test_data_edited_during_a_run_changes_nothing(bench: Bench, tmp_path: Path) -> None:
    expected = with_own_tests(bench, tmp_path)
    bench.add("ref-a")
    bench.add("ref-b")

    def handler(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        expected.write_bytes(b"other\n")
        return reference_run(run, files)

    bench.sandbox = FakeSandbox(handler)
    assert bench.run() == 0
    first, second = (row["result"]["summary"] for row in bench.rows())
    assert first["testsPassed"] == first["testsTotal"]
    assert second["testsPassed"] == second["testsTotal"]


def test_commit_moved_during_a_run_is_an_error(
    bench: Bench, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    bench.add("ref-a")
    labels = iter([COMMIT, "b" * 40])
    monkeypatch.setattr(assessment_runner, "commit_label", lambda _folder: next(labels))
    assert bench.run() == 2
    err = capsys.readouterr().err
    assert COMMIT in err and "b" * 40 in err
    assert bench.meta()["commitAtEnd"] == "b" * 40

    # Quay về commit cũ cũng không biến lượt này thành hợp lệ.
    monkeypatch.setattr(assessment_runner, "commit_label", lambda _folder: COMMIT)
    assert bench.run() == 2


def test_provider_outage_stops_the_run(
    bench: Bench, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    step = FakeStep(LlmUnavailable("quota"))
    use_step(monkeypatch, step)
    for number in range(5):
        bench.add(f"ref-{number}")
    assert bench.run("fake") == 4
    err = capsys.readouterr().err
    assert "python -m evaluation.assessment_runner run" in err
    assert str(bench.out) in err
    assert "--review fake" in err
    assert [row["label"] for row in bench.rows()] == ["ref-0", "ref-1", "ref-2"]

    # Có lại nhà cung cấp: chấm nốt, ba bài kia vẫn là nhận xét hỏng.
    step.error = None
    assert bench.run("fake") == 1
    statuses = [row["result"]["review"]["status"] for row in bench.rows()]
    assert statuses == ["failed"] * 3 + ["done"] * 2


def test_outage_needs_consecutive_failures(bench: Bench, monkeypatch: pytest.MonkeyPatch) -> None:
    class Flaky(FakeStep):
        async def review(self, inp: ReviewInput) -> ReviewOutcome:
            self.error = None if inp.request_id == "ref-2" else LlmUnavailable("quota")
            return await super().review(inp)

    use_step(monkeypatch, Flaky())
    for number in range(5):
        bench.add(f"ref-{number}")
    assert bench.run("fake") == 1
    assert len(bench.rows()) == 5


def test_review_gets_the_policy_of_the_config(
    bench: Bench,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
) -> None:
    set_keys(monkeypatch)
    step = FakeStep()
    use_step(monkeypatch, step)
    bench.add("ref-a")
    assert bench.run("real") == 0
    assert "calculateFee" in step.inputs[0].policy.protected_identifiers
    assert bench.meta()["policy"]["protectedIdentifiers"][0] == "normalizePlate"
    assert "policy" not in capsys.readouterr().err

    bench.config, data = own_config(tmp_path)
    del data["policy"]
    bench.config.write_text(json.dumps(data), encoding="utf-8")
    bench.out = tmp_path / "out-2"
    assert bench.run("real") == 0
    assert "policy" in capsys.readouterr().err
    assert bench.meta()["policy"] is None


def test_oversized_file_is_left_out_like_in_the_worker(
    bench: Bench, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SUBMIT_FILE_MAX_BYTES", str(len(SOLUTION)))
    bench.add("big", SOLUTION + b"\n")
    bench.add("huge", SOLUTION + b"\n" * 10_485_760)
    assert bench.run() == 0
    for row in bench.rows():
        [violation] = row["result"]["rules"]["violations"]
        assert violation["code"] == "file_too_large"
        assert row["result"]["static"]["functions"] == []
    assert not any("charging.cpp" in path for files in bench.static.staged for path in files)


def test_a_second_process_on_the_same_folder_is_refused(
    bench: Bench, capsys: pytest.CaptureFixture[str]
) -> None:
    bench.add("ref-a")
    bench.out.mkdir()
    other = os.open(bench.out, os.O_RDONLY)
    try:
        fcntl.flock(other, fcntl.LOCK_EX)
        assert bench.run() == 2
        assert str(bench.out) in capsys.readouterr().err
        assert list(bench.out.iterdir()) == []
    finally:
        os.close(other)
    assert bench.run() == 0


@pytest.mark.parametrize(
    ("name", "text"),
    [
        ("run.json", "[]"),
        ("run.json", "{"),
        ("results.jsonl", '{"label": "ref-a"}\n'),
        ("results.jsonl", '{"status": "succeeded"}\n'),
        ("results.jsonl", "[]\n"),
        ("results.jsonl", '{"label": "ref-a", "status": "succeeded"}\n'),
    ],
)
def test_damaged_state_file_exits_2(
    bench: Bench, capsys: pytest.CaptureFixture[str], name: str, text: str
) -> None:
    bench.add("ref-a")
    assert bench.run() == 0
    (bench.out / name).write_text(text, encoding="utf-8")
    assert bench.run() == 2
    assert capsys.readouterr().err.strip()
    assert (bench.out / name).read_text("utf-8") == text


def test_leftovers_of_a_killed_run_are_cleaned(bench: Bench) -> None:
    bench.add("ref-a")
    assert bench.run() == 0
    assert bench.sandbox.cleanups == 1
    here = assessment_runner._runner_settings(bench.out).runner_id
    assert here == assessment_runner._runner_settings(bench.out).runner_id
    assert here != assessment_runner._runner_settings(bench.out.parent).runner_id
