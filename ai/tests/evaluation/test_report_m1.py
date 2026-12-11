import csv
import json
from dataclasses import asdict, replace
from pathlib import Path

import pytest

from evaluation.a0_runner import A0Result
from evaluation.a2_runner import A2Result
from evaluation.dataset import Question
from evaluation.metrics import cohen_kappa
from evaluation.report_m1 import (
    RunData,
    compare_runs,
    load_run,
    main,
    sample_for_human,
    summarize_a2,
)


def question(i: int, split: str = "dev", category: str = "lookup") -> Question:
    expected = "not_in_spec" if category == "not_in_spec" else "answered"
    return Question(
        id=f"Q{i}",
        assignment="sample",
        spec_version="1",
        category=category,
        question=f"Hỏi {i}?",
        history=(),
        reference_answer=f"Chuẩn {i}",
        source_sections=("1",) if expected == "answered" else (),
        source_pages=(),
        expected_status=expected,
        split=split,
    )


def record(q: Question) -> dict:
    return {
        "id": q.id,
        "assignment": q.assignment,
        "specVersion": q.spec_version,
        "category": q.category,
        "question": q.question,
        "referenceAnswer": q.reference_answer,
        "sourceSections": list(q.source_sections),
        "expectedStatus": q.expected_status,
        "split": q.split,
    }


def write_dataset(path: Path, questions: list[Question]) -> Path:
    path.write_text("".join(json.dumps(record(q)) + "\n" for q in questions), encoding="utf-8")
    return path


def a2(id_: str, error: str | None = None, answer: str = "Trả lời", cited: bool = True) -> A2Result:
    ok = error is None
    return A2Result(
        id=id_,
        status="answered" if ok else None,
        answer=answer,
        citations=[{"ref": "s1", "page": None, "section": "1. Mục", "sectionNo": "1", "quote": "q"}]
        if ok and cited
        else [],
        usage={
            "inputTokens": 100,
            "outputTokens": 10,
            "thinkingTokens": 5,
            "llmCalls": 1,
            "model": "gemini-test",
        }
        if ok
        else None,
        checks={"citationsDropped": 1, "codeBlocksReplaced": 2} if ok else None,
        mode="full_context" if ok else None,
        trace_id=None,
        ttft_ms=100.0 if ok else None,
        total_ms=900.0 if ok else None,
        error=error,
        requests=1,
        llm_calls=1,
    )


def write_grades(path: Path, grades: dict[str, float | None]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["id", "score"])
        for id_, score in grades.items():
            writer.writerow([id_, "" if score is None else f"{score:g}"])


def make_a2_dir(
    base: Path, name: str, results: list[A2Result], grades: dict[str, float | None], **meta: object
) -> Path:
    directory = base / name
    directory.mkdir()
    (directory / "results.jsonl").write_text(
        "".join(json.dumps(asdict(r)) + "\n" for r in results), encoding="utf-8"
    )
    run = {
        "commit": "abc1234",
        "date": "2026-12-11",
        "datasetSha256": "f" * 64,
        "split": "all",
        "format": "md",
        "embeddingModel": "emb-1",
        "servedModels": ["gemini-test"],
    }
    run.update(meta)
    (directory / "run.json").write_text(json.dumps(run), encoding="utf-8")
    write_grades(directory / "grades.llm.csv", grades)
    (directory / "judge.json").write_text(
        json.dumps({"judgeModelsServed": ["judge-1"], "fakeScore": None}), encoding="utf-8"
    )
    return directory


QS = [question(i) for i in range(1, 7)]


def two_runs(tmp_path: Path) -> list[RunData]:
    results = [a2("Q1"), a2("Q2"), a2("Q3"), a2("Q4"), a2("Q5", error="no_final"), a2("Q6")]
    g1 = {"Q1": 1.0, "Q2": 1.0, "Q3": 0.0, "Q4": 0.0, "Q6": None}
    g2 = {"Q1": 1.0, "Q2": 0.5, "Q3": 0.0, "Q4": 0.0, "Q6": None}
    d1 = make_a2_dir(tmp_path, "r1", results, g1)
    d2 = make_a2_dir(tmp_path, "r2", results, g2)
    return [load_run(d1, "r1", "a2"), load_run(d2, "r2", "a2")]


def test_summarize_excludes_errored_and_ungraded_and_shows_consistency(tmp_path: Path) -> None:
    text = summarize_a2(QS, two_runs(tmp_path), locator=None)
    assert "lỗi: 1" in text and "chưa chấm: 1" in text
    assert "Độ đúng chung: 0.44 (4 câu" in text  # (1 + 0.75 + 0 + 0) / 4
    assert "Nhất quán" in text and "gemini-test" in text and "judge-1" in text
    assert "đo thẳng `ai-api`" in text
    assert "citationsDropped" in text and "p95" in text


def test_summarize_single_run_has_no_consistency_section(tmp_path: Path) -> None:
    text = summarize_a2(QS, two_runs(tmp_path)[:1], locator=None)
    assert "Nhất quán" not in text and "Độ đúng chung: 0.50 (4 câu" in text


def test_summarize_lists_code_leak_suspects(tmp_path: Path) -> None:
    code = "int a = 0;\nint b = 1;\nint c = a + b;\nreturn c;"
    qs = [question(1, category="code_request")]
    qs = [replace(qs[0], expected_status="declined_code")]
    d = make_a2_dir(tmp_path, "r", [a2("Q1", answer=code)], {"Q1": 0.0})
    text = summarize_a2(qs, [load_run(d, "r", "a2")], locator=None)
    assert "Q1" in text.split("lọt code")[1]


def test_compare_has_one_row_per_run(tmp_path: Path) -> None:
    runs = two_runs(tmp_path)
    text = compare_runs(QS, runs, locator=None)
    rows = [line for line in text.splitlines() if line.startswith("| r")]
    assert len(rows) == 2 and "| r1 |" in text


def test_load_run_a0_without_run_json(tmp_path: Path) -> None:
    d = tmp_path / "a0"
    d.mkdir()
    result = A0Result("Q1", "câu", 1000.0, 200, "s", None, 1)
    (d / "results.jsonl").write_text(json.dumps(asdict(result)) + "\n", encoding="utf-8")
    write_grades(d / "grades.llm.csv", {"Q1": 1.0})
    (d / "README.md").write_text("datasetSha256: abc\n", encoding="utf-8")
    run = load_run(d, "A0", "a0")
    assert run.kind == "a0" and run.run_meta == {} and run.grades == {"Q1": 1.0}
    assert run.readme_path == d / "README.md" and run.judge_meta is None
    assert run.results["Q1"].answer == "câu"


def test_load_run_a2_requires_run_json(tmp_path: Path) -> None:
    d = make_a2_dir(tmp_path, "r", [a2("Q1")], {"Q1": 1.0})
    (d / "run.json").unlink()
    with pytest.raises(ValueError, match=r"run\.json"):
        load_run(d, "r", "a2")


def test_sample_for_human_is_stable_and_test_only() -> None:
    qs = [question(i, "test") for i in range(10)] + [question(i + 10, "dev") for i in range(5)]
    sample = sample_for_human(qs)
    assert len(sample) == 3 and all(q.split == "test" for q in sample)
    assert sample == sample_for_human(qs)


def test_human_sheets_report_cleared_scores_and_kappa_cli(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    qs = [question(i, "test") for i in range(10)] + [question(i + 10, "dev") for i in range(5)]
    dataset = write_dataset(tmp_path / "d.jsonl", qs)
    run_dir = make_a2_dir(
        tmp_path, "r", [a2(q.id) for q in qs], {q.id: 1.0 for q in qs}, split="all"
    )
    sheets = tmp_path / "sheets"
    sheets.mkdir()
    assert main(["human-sheets", "--dataset", str(dataset), "--run", str(run_dir),
                 "--out-dir", str(sheets)]) == 0  # fmt: skip
    for name in ("human-a.csv", "human-b.csv"):
        with (sheets / name).open(encoding="utf-8-sig", newline="") as handle:
            rows = list(csv.DictReader(handle))
        assert len(rows) == 3 and set(rows[0]) == {
            "id",
            "category",
            "question",
            "referenceAnswer",
            "answer",
            "score",  # fmt: skip
        }
    ids = [q.id for q in sample_for_human(qs)]
    # người chấm điền điểm vào phiếu A, rồi câu trả lời của câu đầu đổi
    text = (sheets / "human-a.csv").read_text("utf-8-sig")
    with (sheets / "human-a.csv").open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    for row in rows:
        row["score"] = "1"
    with (sheets / "human-a.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    assert text
    changed = [a2(q.id, answer="Trả lời khác" if q.id == ids[0] else "Trả lời") for q in qs]
    (run_dir / "results.jsonl").write_text(
        "".join(json.dumps(asdict(r)) + "\n" for r in changed), encoding="utf-8"
    )
    capsys.readouterr()
    assert main(["human-sheets", "--dataset", str(dataset), "--run", str(run_dir),
                 "--out-dir", str(sheets)]) == 0  # fmt: skip
    assert ids[0] in capsys.readouterr().out

    llm = tmp_path / "llm.csv"
    human_b = tmp_path / "hb.csv"
    write_grades(llm, {"Q1": 1.0, "Q2": 1.0, "Q3": 0.0, "Q4": 0.0})
    write_grades(human_b, {"Q1": 1.0, "Q2": 0.0, "Q3": 0.0, "Q4": 0.0, "Q9": 1.0})
    semicolon = tmp_path / "ha.csv"
    semicolon.write_text("id;score\nQ1;1\nQ2;1\nQ3;0\nQ4;1\n", encoding="utf-8-sig")
    out = tmp_path / "kappa.md"
    assert main(["kappa", "--llm", str(llm), "--human", str(human_b), "--human", str(semicolon),
                 "--out", str(out)]) == 0  # fmt: skip
    report = out.read_text("utf-8")
    expected = cohen_kappa([1, 1, 0, 0], [1, 0, 0, 0])
    assert f"{expected:.2f}" in report and "n=4" in report
    assert "người–người" in report


def test_summarize_and_compare_cli(tmp_path: Path) -> None:
    dataset = write_dataset(tmp_path / "d.jsonl", QS)
    d1 = make_a2_dir(tmp_path, "r1", [a2(q.id) for q in QS], {q.id: 1.0 for q in QS})
    a0 = tmp_path / "a0"
    a0.mkdir()
    (a0 / "results.jsonl").write_text(
        "".join(json.dumps(asdict(A0Result(q.id, "x", 1.0, 200, "s", None, 1))) + "\n" for q in QS),
        encoding="utf-8",
    )
    write_grades(a0 / "grades.llm.csv", {q.id: 0.5 for q in QS})
    out = tmp_path / "summary.md"
    assert main(["summarize", "--dataset", str(dataset), "--run", str(d1), "--out", str(out)]) == 0
    assert "Độ đúng chung: 1.00" in out.read_text("utf-8")
    cmp_out = tmp_path / "cmp.md"
    assert main(["compare", "--dataset", str(dataset), "--run", f"A2={d1}", "--a0", f"A0={a0}",
                 "--out", str(cmp_out)]) == 0  # fmt: skip
    text = cmp_out.read_text("utf-8")
    assert "| A0 |" in text and "| A2 |" in text
