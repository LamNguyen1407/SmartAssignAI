"""Chấm mọi bài trong một thư mục bằng pipeline đánh giá của M5, không cần `ai-api` hay MongoDB.

`python -m evaluation.assessment_runner run --config PATH --submissions DIR --out-dir DIR
[--review off|fake|real]`: mỗi thư mục con của DIR là một bài, tên thư mục là nhãn. Chạy lại cùng
lệnh thì chấm nốt bài chưa xong; bài đã xong mà nhận xét hỏng thì giữ nguyên. Mã thoát:

- 0: mọi bài `succeeded` và không nhận xét nào hỏng.
- 1: có dòng `failed`, hoặc có bước nhận xét hỏng.
- 2: sai tham số hoặc config, thiếu key, cây làm việc chưa commit khi `--review real`, thư mục kết
  quả thuộc một lượt chấm khác điều kiện, khác bài hoặc đang có tiến trình khác dùng, file trạng
  thái hỏng, hay commit đổi trong lúc chấm.
- 3: không dùng được sandbox.
- 4: nhà cung cấp LLM hỏng liên tiếp; chạy lại cùng lệnh để chấm nốt.
"""

import argparse
import asyncio
import fcntl
import hashlib
import json
import os
import re
import shlex
import sys
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from pydantic.alias_generators import to_camel

from app.settings import Settings, SettingsError, load_settings
from app.tracing import NoopTracer
from evaluation.a0_runner import _out_dir
from evaluation.assessment_config import ConfigError, LocalAssessmentConfig, load_local_config
from evaluation.m4_bench import commit_label
from pipelines.assessment.finalize import (
    build_evidence_lines,
    build_final_result,
    review_targets,
    skip_reason,
)
from pipelines.assessment.review_types import (
    ReviewInput,
    ReviewOutcome,
    ReviewStep,
    skipped_review,
)
from pipelines.assessment.scoring import score_deterministic
from pipelines.llm.factory import build_llm_clients
from pipelines.llm.types import LlmUnavailable
from pipelines.review.prompt import ASSESSMENT_REVIEW_PROMPT_ID
from pipelines.review.run import LlmReviewStep
from runner.docker_sandbox import DOCKER_HOST_HINT, DockerSandbox, SandboxImageMissing
from runner.models import OutcomeResultView
from runner.pipeline import CheckInput
from runner.sandbox import Sandbox, SandboxUnavailable
from runner.settings import RunnerSettings, load_sandbox_settings, load_static_settings
from runner.static_stage import run_assessment_checks

LABEL_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
STATUS_OK = "succeeded"
STATUS_FAILED = "failed"

_AI_DIR = Path(__file__).resolve().parents[1]
_COMMIT = re.compile(r"[0-9a-f]{40}")
_IDENTITY_WARNING = (
    "Kết quả ghi nguyên văn tên thư mục bài và log biên dịch (có trích dòng code), rồi được commit "
    "vào repo công khai; lệnh không che tên, mã số sinh viên: chỉ dùng với bài do nhóm viết, "
    "không có danh tính"
)
_NO_POLICY_WARNING = (
    "Config không có `policy`: nhận xét không được che đoạn code trùng lời giải như ở sản phẩm"
)
_MAX_CONSECUTIVE_UNAVAILABLE = 3

# Tên được phép ghi vào `run.json`: mọi biến đổi được điểm, mức hay nhận xét. Danh sách cho phép,
# không chép cả object, để key, token và địa chỉ MongoDB không bao giờ lọt vào.
_REVIEW_SETTINGS = (
    "llm_temperature",
    "llm_thinking",
    "review_max_prompt_tokens",
    "review_max_code_lines",
    "review_max_output_tokens",
    "review_deadline_s",
    "groq_max_input_tokens",
    "gray_min_lines",
    "token_chars_per_token",
    "llm_first_token_timeout_s",
    "llm_idle_timeout_s",
)
_SANDBOX_SETTINGS = (
    "compile_timeout_s",
    "compile_memory_mb",
    "compile_tmpfs_mb",
    "compile_file_size_mb",
    "run_timeout_s",
    "run_memory_mb",
    "run_tmpfs_mb",
    "sanitizer_time_factor",
    "sanitizer_memory_mb",
    "cpus",
    "pids",
    "output_limit_bytes",
    "submit_file_max_bytes",
    "job_timeout_s",
    "staged_max_bytes",
)
_STATIC_SETTINGS = (
    "cppcheck_timeout_s",
    "cppcheck_memory_mb",
    "max_findings",
    "max_functions",
    "lizard_timeout_s",
)
# Khác một trong các khoá này là khác điều kiện đo, không chấm tiếp vào cùng thư mục.
_RESUME_KEYS = (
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
)


class _BadRun(Exception):
    """Tham số hoặc thư mục kết quả không dùng được."""


@dataclass(frozen=True)
class _Grader:
    config: LocalAssessmentConfig
    settings: RunnerSettings
    sandbox: Sandbox
    static_sandbox: Sandbox
    step: ReviewStep | None


def result_row(
    label: str,
    *,
    result: OutcomeResultView | None,
    error: str | None,
    duration_ms: int,
    file_sha256: Mapping[str, str],
) -> dict:
    """`file_sha256`: băm từng file đã chấm, cùng số với `shasum -a 256` trên file bài."""
    return {
        "label": label,
        "status": STATUS_OK if error is None else STATUS_FAILED,
        "error": error,
        "durationMs": duration_ms,
        "fileSha256": dict(file_sha256),
        "result": None if result is None else result.model_dump(by_alias=True, mode="json"),
    }


def _read_files(folder: Path, names: Sequence[str]) -> dict[str, bytes]:
    return {name: (folder / name).read_bytes() for name in names if (folder / name).is_file()}


def file_hashes(files: Mapping[str, bytes]) -> dict[str, str]:
    return {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}


async def _grade(folder: Path, grader: _Grader) -> dict:
    """Mọi lỗi của riêng một bài thành dòng `failed`; sandbox hỏng thì dừng cả lượt."""
    label = folder.name
    files = _read_files(folder, grader.config.submit_files)
    hashes = file_hashes(files)

    def failed(error: str) -> dict:
        return result_row(label, result=None, error=error, duration_ms=0, file_sha256=hashes)

    if not LABEL_PATTERN.fullmatch(label):
        return failed("invalid_label")
    if len(files) < len(grader.config.submit_files):
        return failed("missing_file")

    started = time.monotonic()
    result, error = None, None
    try:
        inp = grader.config.check_input(
            files,
            label=label,
            review_allowed=grader.step is not None,
            max_file_bytes=grader.settings.sandbox.submit_file_max_bytes,
        )
        checked = await run_assessment_checks(
            inp,
            grader.sandbox,
            grader.static_sandbox,
            grader.settings,
            lambda stage: _say(f"{label} · {stage}"),
            _no_beat,
        )
        assert isinstance(checked, OutcomeResultView)
        review = await _review(label, inp, checked, grader)
        result = build_final_result(inp.request, checked, review)
    except SandboxUnavailable:
        raise
    except Exception as err:  # noqa: BLE001 - một bài hỏng không làm hỏng cả lượt
        # chỉ kiểu ngoại lệ: thông báo có thể chứa nội dung bài nộp
        _say(f"{label} · lỗi {type(err).__name__}")
        error = "internal_error"
    duration_ms = round((time.monotonic() - started) * 1000)
    return result_row(
        label, result=result, error=error, duration_ms=duration_ms, file_sha256=hashes
    )


async def _review(
    label: str, inp: CheckInput, result: OutcomeResultView, grader: _Grader
) -> ReviewOutcome:
    """S5, nối như `jobs/assessment_ai.py` nhưng không thử lại: lỗi thành `status="failed"`."""
    req = inp.request
    scores = {item.code: score_deterministic(item, result) for item in req.criteria}
    targets = review_targets(req, scores, result)
    reason = skip_reason(req, llm_enabled=True, has_step=grader.step is not None, targets=targets)
    if reason is not None or grader.step is None:
        return skipped_review(reason or "disabled")
    files = {name: data.decode("utf-8", "replace") for name, data in inp.submitted.items()}
    if not files:
        return skipped_review("no_room_for_code")
    _say(f"{label} · review")
    try:
        return await grader.step.review(
            ReviewInput(
                request_id=label,
                student_ref=req.student_ref,
                files=files,
                redacted_lines=req.redacted_lines,
                policy=req.policy,
                targets=targets,
                evidence_lines=build_evidence_lines(req, result),
            )
        )
    except Exception as err:  # noqa: BLE001 - giữ kết quả S1–S4 của bài
        _say(f"{label} · nhận xét lỗi {type(err).__name__}")
        unavailable = isinstance(err, LlmUnavailable)
        return ReviewOutcome(
            status="failed", reason="provider_unavailable" if unavailable else "internal_error"
        )


async def _no_beat() -> None:
    """Không có hàng đợi nên không có lease để gia hạn."""


def _say(text: str) -> None:
    print(text, file=sys.stderr, flush=True)


def _llm_settings(review: str) -> Settings | None:
    """Đọc như `ai-worker`; biến không dùng ở đây được điền chỗ trống."""
    if review == "off":
        return None
    unused = {"AI_SERVICE_TOKEN": "-" * 32, "MONGODB_URI": "-", "MONGODB_DB": "-"}
    return load_settings({**os.environ, **unused, "LLM_PROVIDER": review})


def _review_step(settings: Settings) -> ReviewStep:
    return LlmReviewStep(build_llm_clients(settings).review, NoopTracer(), settings)


def _runner_settings(out_dir: Path) -> RunnerSettings:
    """Id theo thư mục kết quả: lượt sau dọn được volume mà lượt bị giết để lại."""
    name = hashlib.sha256(str(out_dir.resolve()).encode()).hexdigest()[:12]
    return RunnerSettings(
        mongodb_uri="-",
        mongodb_db="-",
        runner_id=f"grade-{name}",
        sandbox=load_sandbox_settings(),
        static=load_static_settings(),
    )


def _ping(sandbox: Sandbox, fix: str) -> None:
    try:
        sandbox.ping()
    except SandboxImageMissing as exc:
        raise SandboxUnavailable(f"thiếu image {sandbox.image}. Chạy từ gốc repo: {fix}") from exc
    except SandboxUnavailable as exc:
        raise SandboxUnavailable(
            f"{exc}. Kiểm tra {DOCKER_HOST_HINT}; thiếu image thì chạy từ gốc repo: {fix}"
        ) from exc


def _folders(submissions: Path) -> list[Path]:
    if not submissions.is_dir():
        raise _BadRun(f"{submissions}: không phải thư mục")
    folders = sorted((item for item in submissions.iterdir() if item.is_dir()), key=_label)
    if not folders:
        raise _BadRun(f"{submissions}: không có thư mục bài nào")
    return folders


def _label(folder: Path) -> str:
    return folder.name


def _started_meta(out_dir: Path, meta: dict) -> dict:
    """Thư mục đã có lượt chấm thì giữ ngày bắt đầu của nó, và phải cùng điều kiện đo."""
    path = out_dir / "run.json"
    if not path.exists():
        if (out_dir / "results.jsonl").exists():
            raise _BadRun(f"{out_dir} đã có kết quả nhưng thiếu run.json; dùng --out-dir mới")
        return meta
    try:
        started = json.loads(path.read_text("utf-8"))
    except ValueError as exc:
        raise _BadRun(f"{path} không đọc được; dùng --out-dir mới") from exc
    if not isinstance(started, dict) or not isinstance(started.get("date"), str):
        raise _BadRun(f"{path} không phải thông tin lượt chấm; dùng --out-dir mới")
    changed = [
        f"{key}: {started.get(key)} → {meta[key]}"
        for key in _RESUME_KEYS
        if started.get(key) != meta[key]
    ]
    if (ended := started.get("commitAtEnd")) not in (None, started.get("commit")):
        changed.append(f"commit lúc chấm xong là {ended}")
    if changed:
        raise _BadRun(
            f"{out_dir} đã chấm trong điều kiện khác ({'; '.join(changed)}); "
            "chạy lại đúng điều kiện cũ hoặc dùng --out-dir mới"
        )
    return {**meta, "date": started["date"]}


def _finished_rows(path: Path) -> dict[str, dict]:
    """Dòng `succeeded` theo nhãn. Phần cuối chưa có xuống dòng là dòng bị cắt lúc đang ghi."""
    if not path.exists():
        return {}
    *lines, _cut = path.read_bytes().split(b"\n")
    rows: dict[str, dict] = {}
    for number, line in enumerate(lines, start=1):
        try:
            row = json.loads(line)
            label, status = row["label"], row["status"]
            if status == STATUS_OK:
                _review_status(row)
                rows[label] = row
        except (ValueError, KeyError, TypeError) as exc:
            raise _BadRun(f"{path}: dòng {number} hỏng; sửa file hoặc dùng --out-dir mới") from exc
    return rows


def _line(row: Mapping[str, object]) -> str:
    return json.dumps(row, ensure_ascii=False) + "\n"


def _replace(path: Path, text: str) -> None:
    temporary = path.with_name(f"{path.name}.tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)


def _write_rows(path: Path, rows: Mapping[str, dict]) -> None:
    _replace(path, "".join(_line(rows[label]) for label in sorted(rows)))


def _review_status(row: Mapping) -> tuple[str | None, str | None]:
    review = (row["result"] or {}).get("review") if row["status"] == STATUS_OK else None
    return (None, None) if review is None else (review["status"], review["reason"])


def _check_submissions(
    rows: Mapping[str, dict], folders: Sequence[Path], names: Sequence[str]
) -> None:
    """Bài đã chấm phải còn đó và còn nguyên: dòng cũ không được đứng tên cho bài mới."""
    by_label = {folder.name: folder for folder in folders}
    problems = []
    for label, row in rows.items():
        if label not in by_label:
            problems.append(f"{label}: đã chấm nhưng không còn thư mục bài")
        elif row.get("fileSha256") != file_hashes(_read_files(by_label[label], names)):
            problems.append(f"{label}: nội dung bài khác lúc chấm")
    if problems:
        raise _BadRun("; ".join([*problems, "trả lại bài cũ hoặc dùng --out-dir mới"]))


async def _grade_all(
    folders: Sequence[Path], grader: _Grader, path: Path, rows: dict[str, dict]
) -> bool:
    """Chấm nốt vào `rows` và file; `False` khi dừng vì nhà cung cấp LLM hỏng liên tiếp."""
    # Dòng hỏng và dòng `failed` không có trong `rows`: bài của chúng được chấm lại dưới đây.
    _write_rows(path, rows)
    unavailable = 0
    for folder in folders:
        label = folder.name
        if label in rows:
            continue
        row = await _grade(folder, grader)
        is_last = all(label > done for done in rows)
        rows[label] = row
        if is_last:
            with path.open("a", encoding="utf-8") as out:
                out.write(_line(row))
                out.flush()
        else:
            _write_rows(path, rows)
        status, reason = _review_status(row)
        if reason == "provider_unavailable":
            unavailable += 1
            if unavailable >= _MAX_CONSECUTIVE_UNAVAILABLE:
                return False
        elif status != "skipped":
            unavailable = 0
    return True


@contextmanager
def _locked(out_dir: Path) -> Iterator[None]:
    """Hai tiến trình cùng ghi một thư mục sẽ nhân đôi dòng. Khoá tự mất khi tiến trình chết."""
    out_dir.mkdir(parents=True, exist_ok=True)
    handle = os.open(out_dir, os.O_RDONLY)
    try:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise _BadRun(f"{out_dir} đang được một tiến trình khác dùng") from exc
        yield
    finally:
        os.close(handle)


def _picked(settings: object, names: Sequence[str]) -> dict[str, object]:
    return {to_camel(name): getattr(settings, name) for name in names}


def _resume_command(args: argparse.Namespace) -> str:
    options = {
        "--config": args.config,
        "--submissions": args.submissions,
        "--out-dir": args.out_dir,
        "--review": args.review,
    }
    parts = [f"{name} {shlex.quote(str(value))}" for name, value in options.items()]
    return " ".join(["python -m evaluation.assessment_runner run", *parts])


def _run(args: argparse.Namespace, sandbox: Sandbox | None, static_sandbox: Sandbox | None) -> int:
    config = load_local_config(args.config)
    folders = _folders(args.submissions)
    settings = _runner_settings(args.out_dir)
    llm = _llm_settings(args.review)
    commit = commit_label(_AI_DIR)
    dirty = _COMMIT.fullmatch(commit) is None
    if args.review == "real" and dirty:
        raise _BadRun(f"--review real cần cây làm việc đã commit, đang là: {commit}")

    sandbox = sandbox or DockerSandbox.from_env(
        image=settings.sandbox.image, runner_id=settings.runner_id
    )
    static_sandbox = static_sandbox or DockerSandbox.from_env(
        image=settings.static.image, runner_id=settings.runner_id
    )
    _ping(sandbox, f"docker pull {sandbox.image}")
    _ping(
        static_sandbox,
        f"docker build -t {static_sandbox.image} -f ai/runner/static.Dockerfile ai/runner",
    )
    meta = {
        "commit": commit,
        "commitAtEnd": None,
        "dirty": dirty,
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
        "review": args.review,
        # chỉ là route đã cấu hình; model đã trả lời nằm ở `review.model` của từng dòng
        "models": {"primary": llm.review_model_primary, "fallback": llm.review_model_fallback}
        if llm is not None and args.review == "real"
        else None,
        "promptVersion": None if llm is None else ASSESSMENT_REVIEW_PROMPT_ID,
        "sandboxImage": sandbox.image,
        "staticImage": static_sandbox.image,
        "sandboxImageId": sandbox.image_id(),
        "staticImageId": static_sandbox.image_id(),
        "configSha256": config.sha256,
        "policy": None if config.policy is None else config.policy.model_dump(by_alias=True),
        "settings": {
            "review": None if llm is None else _picked(llm, _REVIEW_SETTINGS),
            "sandbox": _picked(settings.sandbox, _SANDBOX_SETTINGS),
            "static": _picked(settings.static, _STATIC_SETTINGS),
        },
        "count": len(folders),
    }
    grader = _Grader(
        config=config,
        settings=settings,
        sandbox=sandbox,
        static_sandbox=static_sandbox,
        step=None if llm is None else _review_step(llm),
    )
    _say(_IDENTITY_WARNING)
    if args.review == "real" and config.policy is None:
        _say(_NO_POLICY_WARNING)
    with _locked(args.out_dir):
        return _run_locked(args, folders, grader, meta)


def _run_locked(
    args: argparse.Namespace, folders: Sequence[Path], grader: _Grader, meta: dict
) -> int:
    results, run_json = args.out_dir / "results.jsonl", args.out_dir / "run.json"

    def write_meta() -> None:
        _replace(run_json, json.dumps(meta, ensure_ascii=False, indent=2) + "\n")

    meta = _started_meta(args.out_dir, meta)
    rows = _finished_rows(results)
    _check_submissions(rows, folders, grader.config.submit_files)
    grader.sandbox.cleanup_leftovers()
    write_meta()
    finished = asyncio.run(_grade_all(folders, grader, results, rows))
    # Tiến trình con nạp code từ đĩa cho từng bài, nên commit đổi giữa chừng là lẫn hai bản code.
    meta["commitAtEnd"] = commit_label(_AI_DIR)
    write_meta()
    if meta["commitAtEnd"] != meta["commit"]:
        raise _BadRun(
            f"commit đổi trong lúc chấm ({meta['commit']} → {meta['commitAtEnd']}); "
            "bỏ kết quả này và chạy lại với --out-dir mới"
        )
    failed = sum(row["status"] == STATUS_FAILED for row in rows.values())
    bad_reviews = sum(_review_status(row)[0] == "failed" for row in rows.values())
    print(f"{len(rows)} bài, {failed} hỏng, {bad_reviews} nhận xét hỏng: {results}")
    if not finished:
        _say(
            f"Nhà cung cấp LLM hỏng {_MAX_CONSECUTIVE_UNAVAILABLE} bài liên tiếp. Nhận xét của các "
            "bài đó giữ nguyên là hỏng (không đo được), không chấm lại trong thư mục này. Chạy lại "
            f"lệnh sau để chấm nốt các bài còn lại:\n{_resume_command(args)}"
        )
        return 4
    return 1 if failed or bad_reviews else 0


def main(
    argv: list[str] | None = None,
    *,
    sandbox: Sandbox | None = None,
    static_sandbox: Sandbox | None = None,
) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.assessment_runner")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run")
    run.add_argument("--config", type=Path, required=True)
    run.add_argument("--submissions", type=Path, required=True)
    run.add_argument("--out-dir", type=_out_dir, required=True)
    run.add_argument("--review", choices=["off", "fake", "real"], default="off")
    args = parser.parse_args(argv)
    try:
        return _run(args, sandbox, static_sandbox)
    except (ConfigError, SettingsError, _BadRun) as exc:
        _say(str(exc))
        return 2
    except SandboxUnavailable as exc:
        _say(f"Không dùng được sandbox: {exc}")
        return 3


if __name__ == "__main__":
    sys.exit(main())
