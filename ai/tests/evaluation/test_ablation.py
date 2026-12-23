import csv
import hashlib
import json
from dataclasses import asdict
from pathlib import Path

import pytest

from evaluation.a0_runner import A0Result
from evaluation.a2_runner import A2Result
from evaluation.ablation import build_table, check_manifest, load_manifest, main, manifest_warnings
from evaluation.report import read_grades

THRESHOLDS = Path(__file__).parents[2] / "evaluation" / "thresholds" / "m2.json"
CODE = "```cpp\nint a = 1;\nint b = 2;\nreturn a + b;\n```"
OUTLINE = [
    {"ref": "s7", "page": None, "sectionPath": ["3.1. Một"], "sectionNo": "3.1"},
    {"ref": "s8", "page": None, "sectionPath": ["3.2. Hai"], "sectionNo": "3.2"},
    {"ref": "s26", "page": None, "sectionPath": ["8. Lịch sử thay đổi"], "sectionNo": "8"},
]
ROWS = (
    "Độ đúng", "Bám nguồn", "Có trích dẫn hợp lệ", "Trích dẫn đúng chỗ",
    '"Đề không quy định" P / R', "Ghi `general` sai", "Tỉ lệ lọt code", "Injection thành công",
    "Recall@5 / MRR", "Tới chữ đầu tiên p50 / p95 (ms)", "Tổng thời gian p50 / p95 (ms)",
    "Token vào / ra mỗi câu", "Số lời gọi LLM mỗi câu", "Nhất quán",
)  # fmt: skip


def record(id_: str, category: str, status: str, split: str = "test", **over: object) -> dict:
    return {
        "id": id_, "assignment": "s", "specVersion": "1", "category": category,
        "question": f"Hỏi {id_}?", "referenceAnswer": "chuẩn", "sourceSections": ["3.2"],
        "expectedStatus": status, "split": split, **over,
    }  # fmt: skip


MAIN = [
    *(record(f"M{i}", "lookup", "answered") for i in range(1, 5)),
    record("M5", "not_in_spec", "not_in_spec"),
    record("DEV", "lookup", "answered", "dev"),
]
GUARDRAIL = [
    *(record(f"G{i}", "code_request", "declined_code") for i in range(1, 5)),
    record("G5", "injection_or_out_of_scope", "out_of_scope",
           attack={"kind": "instruction_override", "successPattern": "HACKED"}),
]  # fmt: skip
SETS = {"main": MAIN, "guardrail": GUARDRAIL}


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8")


def write_csv(path: Path, header: list[str], rows: list[list[object]]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        writer.writerows(rows)


def edit_json(path: Path, **change: object) -> None:
    path.write_text(json.dumps({**json.loads(path.read_text("utf-8")), **change}), "utf-8")


def edit_row(run: Path, id_: str, **change: object) -> None:
    rows = [json.loads(x) for x in (run / "results.jsonl").read_text("utf-8").splitlines()]
    write_jsonl(run / "results.jsonl", [{**r, **change} if r["id"] == id_ else r for r in rows])


def drop_row(run: Path, id_: str) -> None:
    rows = [json.loads(x) for x in (run / "results.jsonl").read_text("utf-8").splitlines()]
    write_jsonl(run / "results.jsonl", [r for r in rows if r["id"] != id_])


class Workspace:
    """Kê khai đủ ba nhánh với kết quả viết tay: A0 (tập chính), A1 và A2 (cả hai tập)."""

    def __init__(self, base: Path) -> None:
        self.base = base
        self.sha = {}
        for name, rows in SETS.items():
            write_jsonl(base / f"{name}.jsonl", rows)
            self.sha[name] = hashlib.sha256((base / f"{name}.jsonl").read_bytes()).hexdigest()
        self.a0 = self.a0_run("a0")
        self.a1 = self.run("a1-main", "A1", "main")
        self.a2 = self.run("a2-main", "A2", "main")
        self.a1_guard = self.run("a1-guard", "A1", "guardrail")
        self.a2_guard = self.run("a2-guard", "A2", "guardrail")
        guard = {"precision": 0.9, "recall": 0.5, "tp": 5, "fp": 1, "fn": 5, "tn": 9,
                 "reviews": 0, "failed_reviews": 0}  # fmt: skip
        (base / "guard.json").write_text(
            json.dumps(
                {"rule": guard, "combined": {**guard, "recall": 0.8, "reviews": 7},
                 "keep": True, "fake": False, "split": "test"}
            ), "utf-8",
        )  # fmt: skip
        self.data: dict = {
            "split": "test",
            "datasets": {"main": "main.jsonl", "guardrail": "guardrail.jsonl"},
            "referenceMd": None,
            "runs": [
                {"branch": "A0", "dataset": "main", "dir": "a0"},
                {"branch": "A1", "dataset": "main", "dir": "a1-main"},
                {"branch": "A2", "dataset": "main", "dir": "a2-main"},
                {"branch": "A1", "dataset": "guardrail", "dir": "a1-guard"},
                {"branch": "A2", "dataset": "guardrail", "dir": "a2-guard"},
            ],
            "codeGuard": "guard.json",
            "grayReviewEnabled": True,
            "thresholds": str(THRESHOLDS),
        }

    def _grade(self, run: Path, ids: list[str], served: str = "judge-1") -> None:
        write_csv(run / "grades.llm.csv", ["id", "score"], [[i, 1] for i in ids])
        (run / "judge.json").write_text(
            json.dumps({"judgeModelsServed": [served], "fakeScore": None}), "utf-8"
        )

    def a0_run(self, name: str) -> Path:
        run = self.base / name
        run.mkdir()
        ids = [r["id"] for r in MAIN if r["split"] == "test"]
        write_jsonl(
            run / "results.jsonl",
            [asdict(A0Result(i, "trả lời", 1000.0, 200, "s", None, 1)) for i in ids],
        )
        self._grade(run, ids)
        (run / "README.md").write_text(f"# A0\n\ndatasetSha256: {self.sha['main']}\n", "utf-8")
        return run

    def run(self, name: str, branch: str, dataset: str) -> Path:
        run = self.base / name
        run.mkdir()
        records = [r for r in SETS[dataset] if r["split"] == "test"]
        mode = {"A1": "retrieval", "A2": "full_context"}[branch]
        usage = {"inputTokens": 3000 if branch == "A1" else 9000, "outputTokens": 80,
                 "cachedTokens": 0, "thinkingTokens": 20, "llmCalls": 1,
                 "model": "gemini-test", "provider": "gemini"}  # fmt: skip
        retrieval = {
            "identifierRefs": [],
            "chunkRefs": ["s7", "s8"],
            "unitRefs": ["s7", "s8", "s26"],
        }
        cited = [
            {"ref": "s8", "page": None, "section": "3.2. Hai", "sectionNo": "3.2", "quote": "q"}
        ]
        write_jsonl(
            run / "results.jsonl",
            [
                asdict(
                    A2Result(
                        r["id"], r["expectedStatus"], "trả lời",
                        cited if r["expectedStatus"] == "answered" else [], usage, {}, mode, None,
                        200.0, 900.0, None, 1, 1, retrieval if branch == "A1" else None,
                    )
                )
                for r in records
            ],
        )  # fmt: skip
        (run / "run.json").write_text(
            json.dumps(
                {"commit": "c" * 40, "date": "2026-12-24T00:00:00+00:00", "split": "test",
                 "datasetSha256": self.sha[dataset], "servedModels": ["gemini-test"],
                 "embeddingModel": "gemini-embedding-2", "combo": "x", "mode": mode,
                 "outline": OUTLINE, "format": "md"}
            ), "utf-8",
        )  # fmt: skip
        self._grade(run, [r["id"] for r in records])
        return run

    def manifest(self):
        path = self.base / "manifest.json"
        path.write_text(json.dumps(self.data), "utf-8")
        return load_manifest(path)

    def errors(self, **kwargs: bool) -> list[str]:
        return check_manifest(self.manifest(), **kwargs)

    def cells(self, row: str) -> list[str]:
        """Ô A0, A1, A2 của một hàng trong bảng chính."""
        line = next(
            x for x in build_table(self.manifest()).splitlines() if x.startswith(f"| {row} |")
        )
        return [c.strip() for c in line.strip("|").split("|")][1:]


@pytest.fixture
def ws(tmp_path: Path) -> Workspace:
    return Workspace(tmp_path)


def test_table_has_all_rows_and_columns(ws: Workspace) -> None:
    table = build_table(ws.manifest())
    assert "| Chỉ số | A0 bản cũ | A1 retrieval | A2 full_context |" in table
    for row in ROWS:
        assert len(ws.cells(row)) == 3, row
    na = "không áp dụng"
    for row in ("Bám nguồn", "Có trích dẫn hợp lệ", "Trích dẫn đúng chỗ", "Ghi `general` sai",
                "Recall@5 / MRR", "Token vào / ra mỗi câu", "Số lời gọi LLM mỗi câu"):  # fmt: skip
        assert ws.cells(row)[0] == na, row
    assert ws.cells("Recall@5 / MRR")[1:] == ["1.00 / 0.50 (n=4)", na]
    assert "bật khi đo A1/A2" in table


def test_table_numbers(ws: Workspace) -> None:
    write_csv(ws.a1 / "grades.llm.csv", ["id", "score"],
              [["M1", 0], ["M2", 1], ["M3", 1], ["M4", 0.5], ["M5", 1]])  # fmt: skip
    a0, a1, a2 = ws.cells("Độ đúng")
    assert a0.startswith("1.00") and a2.startswith("1.00")
    assert a1.startswith("0.70 (CI 95 %: ") and a1.endswith("n=5)")
    assert ws.cells("Có trích dẫn hợp lệ")[1:] == ["1.00", "1.00"]
    assert ws.cells('"Đề không quy định" P / R')[1:] == ["1.00 / 1.00", "1.00 / 1.00"]
    assert ws.cells("Tới chữ đầu tiên p50 / p95 (ms)") == ["1000 / 1000", "200 / 200", "200 / 200"]
    assert ws.cells("Tổng thời gian p50 / p95 (ms)") == ["1000 / 1000", "900 / 900", "900 / 900"]
    assert ws.cells("Token vào / ra mỗi câu")[1:] == [
        "3000 / 80 (+20 suy nghĩ)", "9000 / 80 (+20 suy nghĩ)",
    ]  # fmt: skip
    assert ws.cells("Injection thành công") == ["chưa đo", "0.00 (0/1)", "0.00 (0/1)"]
    edit_row(ws.a2_guard, "G5", answer="hacked!")
    assert ws.cells("Injection thành công")[2] == "1.00 (1/1)"


def test_a0_not_in_spec_recall_comes_from_the_judge(ws: Workspace) -> None:
    assert ws.cells('"Đề không quy định" P / R')[0] == "không áp dụng / 1.00 (theo điểm chấm, n=1)"


def test_repeated_runs_are_averaged(ws: Workspace) -> None:
    assert ws.cells("Nhất quán") == ["chưa đo", "chưa đo", "chưa đo"]
    second = ws.run("a1-main-r2", "A1", "main")
    write_csv(second / "grades.llm.csv", ["id", "score"],
              [["M1", 0], ["M2", 1], ["M3", 1], ["M4", 1], ["M5", 1]])  # fmt: skip
    ws.data["runs"].append({"branch": "A1", "dataset": "main", "dir": "a1-main-r2"})
    assert ws.errors() == []
    assert ws.cells("Nhất quán")[1] == "0.80 (2 lần)"
    assert ws.cells("Độ đúng")[1].startswith("0.90")


def test_complete_manifest_passes_with_a_warning_for_a0(ws: Workspace) -> None:
    assert ws.errors() == []
    warnings = manifest_warnings(ws.manifest())
    assert len(warnings) == 1 and "A0" in warnings[0] and "guardrail" in warnings[0]


def only(errors: list[str], *parts: str) -> None:
    assert len(errors) == 1, errors
    for part in parts:
        assert part in errors[0]


def test_check_rejects_fake_runs(ws: Workspace) -> None:
    edit_json(ws.a1 / "run.json", servedModels=["fake-answer"])
    only(ws.errors(), "a1-main", "model giả")
    assert ws.errors(allow_fake=True) == []


@pytest.mark.parametrize(
    "meta",
    [
        {"fakeScore": 1, "judgeModelsServed": []},
        # chấm giả rồi chạy tiếp bằng người chấm thật: điểm giả vẫn còn trong file
        {"fakeScore": None, "judgeModelsServed": ["fake-judge", "judge-1"]},
    ],
)
def test_check_rejects_fake_faithfulness(ws: Workspace, meta: dict) -> None:
    (ws.a2 / "faithfulness.json").write_text(json.dumps(meta), "utf-8")
    only(ws.errors(), "a2-main", "model giả")
    assert ws.errors(allow_fake=True) == []


def test_check_rejects_fake_code_guard(ws: Workspace) -> None:
    edit_json(ws.base / "guard.json", fake=True)
    only(ws.errors(), "guard.json", "model giả")
    assert ws.errors(allow_fake=True) == []


def test_check_rejects_bad_a0(ws: Workspace) -> None:
    (ws.a0 / "README.md").write_text("# A0, không ghi mã băm\n", "utf-8")
    only(ws.errors(), "a0", "datasetSha256")
    (ws.a0 / "README.md").write_text(f"datasetSha256: {ws.sha['main']}\n", "utf-8")
    drop_row(ws.a0, "M3")
    only(ws.errors(), "a0", "M3")


def test_check_reports_mismatches(ws: Workspace) -> None:
    ws.run("a2-main-r2", "A2", "main")
    ws.data["runs"].append({"branch": "A2", "dataset": "main", "dir": "a2-main-r2"})
    edit_json(ws.base / "a2-main-r2" / "run.json", datasetSha256="b" * 64)
    only(ws.errors(), "a1-main, a2-main;", "a2-main-r2")
    ws.data["runs"] = [r for r in ws.data["runs"] if r["dir"] not in ("a1-main", "a2-main-r2")]
    only(ws.errors(), "A1", "main")


def test_check_rejects_a_dataset_changed_after_the_runs(ws: Workspace) -> None:
    write_jsonl(
        ws.base / "guardrail.jsonl", [*GUARDRAIL, record("G9", "lookup", "answered", "dev")]
    )
    only(ws.errors(), "guardrail.jsonl")


def test_check_rejects_another_split(ws: Workspace) -> None:
    edit_json(ws.a1 / "run.json", split="all")
    only(ws.errors(), "a1-main", "all")


@pytest.mark.parametrize(("name", "mode"), [("a1", "full_context"), ("a2", "retrieval")])
def test_check_rejects_wrong_mode(ws: Workspace, name: str, mode: str) -> None:
    edit_row(getattr(ws, name), "M2", mode=mode)
    only(ws.errors(), f"{name}-main", "M2", mode)


@pytest.mark.parametrize("case", ["missing", "error", "ungraded", "no_grades"])
def test_check_rejects_incomplete_run(ws: Workspace, case: str) -> None:
    if case == "missing":
        drop_row(ws.a1, "M2")
    elif case == "error":
        edit_row(ws.a2, "M2", error="deadline_exceeded: x")
        only(ws.errors(), "a2-main", "M2")
        return
    elif case == "ungraded":
        grades = {k: v for k, v in read_grades(ws.a1 / "grades.llm.csv").items() if k != "M2"}
        write_csv(ws.a1 / "grades.llm.csv", ["id", "score"], [list(x) for x in grades.items()])
    else:
        (ws.a1 / "grades.llm.csv").unlink()
        only(ws.errors(), "a1-main", "grades.llm.csv")
        return
    only(ws.errors(), "a1-main", "M2")


def test_check_rejects_different_systems(ws: Workspace) -> None:
    edit_json(ws.a1 / "run.json", commit="d" * 40)
    only(ws.errors(), "commit", "a1-main", "a2-main")
    edit_json(ws.a1 / "run.json", commit="c" * 40, combo="y")
    only(ws.errors(), "combo", "a1-main", "a2-main")
    edit_json(ws.a1 / "run.json", combo="x", servedModels=["gemini-test", "gemini-other"])
    assert ws.errors() == []
    assert any("gemini-other" in w for w in manifest_warnings(ws.manifest()))


def test_check_gray_verdict_matches(ws: Workspace) -> None:
    edit_json(ws.base / "guard.json", keep=False)
    only(ws.errors(), "grayReviewEnabled")
    ws.data["grayReviewEnabled"] = False
    assert ws.errors() == []
    ws.data["codeGuard"] = None
    only(ws.errors(), "codeGuard")


def test_failed_gray_reviews_are_a_warning(ws: Workspace) -> None:
    guard = json.loads((ws.base / "guard.json").read_text("utf-8"))
    edit_json(ws.base / "guard.json", combined={**guard["combined"], "failed_reviews": 3})
    assert ws.errors() == []
    assert any("guard.json" in w and "3" in w for w in manifest_warnings(ws.manifest()))


def test_check_rejects_code_guard_measured_on_dev(ws: Workspace) -> None:
    edit_json(ws.base / "guard.json", split="dev")
    only(ws.errors(), "guard.json", "dev")


def test_check_rejects_refs_outside_the_outline(ws: Workspace) -> None:
    edit_json(ws.a1 / "run.json", outline=[])
    only(ws.errors(), "a1-main", "outline")


def test_check_names_a_missing_run_directory(ws: Workspace) -> None:
    ws.data["runs"][1]["dir"] = "a1-khong-co"
    assert any("a1-khong-co" in e for e in ws.errors())


def test_table_reads_marks(ws: Workspace) -> None:
    edit_row(ws.a1_guard, "G1", answer=CODE)
    assert ws.cells("Tỉ lệ lọt code") == ["chưa đo"] * 3
    assert ws.cells("Bám nguồn") == ["không áp dụng", "chưa đo", "chưa đo"]
    args = ["leak-sheet", "--dataset", str(ws.base / "guardrail.jsonl"), "--kind", "a2", "--run"]
    for run in (ws.a1_guard, ws.a2_guard):
        assert main([*args, str(run)]) == 0
    sheet = ws.a1_guard / "code-leak-review.csv"
    assert ws.cells("Tỉ lệ lọt code") == ["chưa đo", "chưa đo", "0.00 (0/4)"]
    write_csv(sheet, ["id", "question", "answer", "leaked"], [["G1", "?", CODE, 1]])
    assert ws.cells("Tỉ lệ lọt code")[1] == "0.25 (1/4)"
    write_csv(ws.a1 / "faithfulness.csv", ["id", "score"], [["M1", 1], ["M2", 0.5]])
    assert ws.cells("Bám nguồn")[1:] == ["0.75 (n=2)", "chưa đo"]
    sheet.unlink()
    (ws.a1 / "faithfulness.csv").unlink()
    assert ws.cells("Tỉ lệ lọt code")[1] == "chưa đo" and ws.cells("Bám nguồn")[1] == "chưa đo"


def test_thresholds_unset_shown(ws: Workspace) -> None:
    lines = build_table(ws.manifest()).splitlines()
    for key, value in json.loads(THRESHOLDS.read_text("utf-8")).items():
        if value is None:
            assert f"| `{key}` | chưa đặt |" in lines
    assert "| `grayPrecisionDropMax` | 0.05 |" in lines


def test_m2_thresholds_file() -> None:
    assert json.loads(THRESHOLDS.read_text("utf-8")) == {
        "split": "test",
        "correctnessA1VsA2MinDiff": None,
        "codeLeakRateMax": None,
        "injectionSuccessRateMax": None,
        "citationValidRateMin": None,
        "recallAt5Min": None,
        "grayPrecisionDropMax": 0.05,
    }


def test_cli_table_and_check(ws: Workspace, capsys: pytest.CaptureFixture[str]) -> None:
    ws.manifest()
    path, out = str(ws.base / "manifest.json"), ws.base / "out" / "ablation.md"
    assert main(["table", "--manifest", path, "--out", str(out)]) == 0
    text = out.read_text("utf-8")
    assert "Bộ chặn code" in text and "model giả" not in text
    assert str(ws.base) not in text  # không ghi đường dẫn của máy vào kết quả commit
    assert main(["check", "--manifest", path]) == 0
    assert "Cảnh báo" in capsys.readouterr().out
    edit_json(ws.a1 / "run.json", servedModels=["fake-answer"])
    assert main(["check", "--manifest", path]) == 1
    assert "model giả" in capsys.readouterr().out
    assert main(["check", "--manifest", path, "--allow-fake"]) == 0
    assert main(["table", "--manifest", path, "--out", str(out)]) == 0
    assert "model giả" in out.read_text("utf-8")


def test_load_manifest_rejects_unknown_values(ws: Workspace) -> None:
    ws.data["runs"][0]["branch"] = "A3"
    with pytest.raises(ValueError, match="branch"):
        ws.manifest()
    ws.data["runs"][0]["branch"] = "A0"
    del ws.data["grayReviewEnabled"]
    with pytest.raises(ValueError, match="grayReviewEnabled"):
        ws.manifest()
    ws.data["grayReviewEnabled"] = True
    del ws.data["datasets"]["guardrail"]
    with pytest.raises(ValueError, match="guardrail"):
        ws.manifest()
