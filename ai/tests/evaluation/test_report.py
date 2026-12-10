import csv
from pathlib import Path

import pytest

from evaluation.a0_runner import A0Result
from evaluation.dataset import Question
from evaluation.report import percentile, read_grades, summarize, write_grading_sheet


def question(id_: str, category: str = "lookup") -> Question:
    return Question(
        id=id_,
        assignment="sample",
        spec_version="1",
        category=category,
        question=f"Câu hỏi {id_}?",
        history=(),
        reference_answer="Đáp án chuẩn",
        source_sections=("1.1",),
        source_pages=(),
        expected_status="answered",
        split="dev",
    )


def result(id_: str, latency: float | None = 100.0, error: str | None = None) -> A0Result:
    return A0Result(
        id=id_,
        answer=None if error else f"Trả lời {id_}",
        latency_ms=None if error else latency,
        http_status=503 if error else 200,
        chat_session_id=None if error else "s1",
        error=error,
        requests=1,
    )


def test_percentile_interpolates_linearly():
    assert percentile([100, 200, 300, 400], 50) == 250
    assert percentile([100, 200, 300, 400], 95) == pytest.approx(385)
    assert percentile([400, 100, 300, 200], 50) == 250


def test_percentile_single_value_and_empty():
    assert percentile([7], 95) == 7
    with pytest.raises(ValueError):
        percentile([], 50)


def write_sheet_with_scores(path: Path, rows: dict[str, str]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["id", "score"])
        for id_, score in rows.items():
            writer.writerow([id_, score])


def test_read_grades_accepts_decimal_comma_and_skips_blank(tmp_path: Path):
    path = tmp_path / "grading.csv"
    write_sheet_with_scores(path, {"a": "1", "b": "0", "c": "0.5", "d": "0,5", "e": ""})
    assert read_grades(path) == {"a": 1.0, "b": 0.0, "c": 0.5, "d": 0.5}


def test_read_grades_rejects_out_of_range_with_id(tmp_path: Path):
    path = tmp_path / "grading.csv"
    write_sheet_with_scores(path, {"q7": "2"})
    with pytest.raises(ValueError, match="q7"):
        read_grades(path)


def test_grading_sheet_columns_and_excel_encoding(tmp_path: Path):
    path = tmp_path / "grading.csv"
    write_grading_sheet([question("a")], {"a": result("a")}, path)
    assert path.read_bytes().startswith(b"\xef\xbb\xbf")
    with path.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    assert list(rows[0]) == ["id", "category", "question", "referenceAnswer", "answer", "score"]
    assert rows[0]["question"] == "Câu hỏi a?"
    assert rows[0]["answer"] == "Trả lời a"


def test_grading_sheet_keeps_existing_scores(tmp_path: Path):
    path = tmp_path / "grading.csv"
    write_grading_sheet([question("a")], {"a": result("a")}, path)
    with path.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    rows[0]["score"] = "0.5"
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    write_grading_sheet([question("a")], {"a": result("a")}, path)
    assert read_grades(path) == {"a": 0.5}


def test_summarize_counts_latency_accuracy_and_unrun():
    questions = [
        question("a"),
        question("b", "edge_case"),
        question("c"),
        question("d"),
    ]
    results = {
        "a": result("a", 100.0),
        "b": result("b", 300.0),
        "c": result("c", error="HTTP 503: x"),
    }
    text = summarize(questions, results, {"a": 1.0, "b": 0.5})
    assert "Câu lỗi: 1" in text
    assert "p50: 200" in text
    assert "p95: 290" in text
    assert "Độ đúng chung: 0.75" in text
    assert "lookup" in text and "edge_case" in text
    assert "chưa chạy" in text


def test_summarize_without_grades_says_not_graded():
    text = summarize([question("a")], {"a": result("a")}, None)
    assert "chưa chấm" in text
