"""Phiếu chấm điểm và bản tổng hợp cho lượt chạy A0."""

import csv
import io
from collections.abc import Sequence
from pathlib import Path
from typing import TYPE_CHECKING

from evaluation.dataset import Question

if TYPE_CHECKING:
    from evaluation.a0_runner import A0Result

SHEET_COLUMNS = ["id", "category", "question", "referenceAnswer", "answer", "score"]


def percentile(values: Sequence[float], p: float) -> float:
    if not values:
        raise ValueError("percentile cần ít nhất một giá trị")
    ordered = sorted(values)
    position = (len(ordered) - 1) * p / 100
    low = int(position)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)


def _read_sheet(path: Path, required: Sequence[str] = ("id", "score")) -> list[dict[str, str]]:
    text = path.read_text(encoding="utf-8-sig")
    header = text.split("\n", 1)[0]
    # Excel ở vùng dùng dấu phẩy thập phân lưu CSV bằng dấu ';'.
    delimiter = ";" if ";" in header and "," not in header else ","
    reader = csv.DictReader(io.StringIO(text, newline=""), delimiter=delimiter)
    missing = [c for c in required if c not in (reader.fieldnames or [])]
    if missing:
        raise ValueError(
            f"{path}: thiếu cột {', '.join(missing)}; "
            "lưu lại dạng CSV UTF-8, phân cách bằng dấu phẩy hoặc dấu chấm phẩy"
        )
    return list(reader)


def _grades(rows: list[dict[str, str]]) -> dict[str, float]:
    grades: dict[str, float] = {}
    for row in rows:
        raw = (row.get("score") or "").strip()
        if not raw:
            continue
        try:
            score = float(raw.replace(",", "."))
        except ValueError as err:
            raise ValueError(f"{row['id']}: điểm {raw!r} không phải số") from err
        if score not in (0.0, 0.5, 1.0):
            raise ValueError(f"{row['id']}: điểm {raw!r} phải là 0, 0.5 hoặc 1")
        grades[row["id"]] = score
    return grades


def read_grades(path: Path) -> dict[str, float]:
    return _grades(_read_sheet(path))


def _same_text(a: str, b: str) -> bool:
    # Mở rồi lưu lại bằng Excel có thể đổi xuống dòng trong ô (\n thành \r\n).
    return a.split() == b.split()


def write_grading_sheet(
    questions: list[Question], results: "dict[str, A0Result]", path: Path
) -> list[str]:
    """Ghi phiếu chấm; giữ điểm cũ chỉ khi câu trả lời không đổi. Trả về id bị bỏ điểm."""
    rows = _read_sheet(path) if path.exists() else []
    kept = _grades(rows)
    old_answers = {row["id"]: row.get("answer") or "" for row in rows}
    cleared: list[str] = []
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(SHEET_COLUMNS)
        for q in questions:
            result = results.get(q.id)
            answer = ""
            if result is not None:
                answer = result.answer if result.answer is not None else f"[LỖI] {result.error}"
            score = kept.get(q.id)
            if score is not None and not _same_text(old_answers[q.id], answer):
                score = None
                cleared.append(q.id)
            writer.writerow(
                [q.id, q.category, q.question, q.reference_answer, answer]
                + ["" if score is None else f"{score:g}"]
            )
    return cleared


def _fmt(value: float) -> str:
    return f"{value:.0f}" if value == int(value) else f"{value:.1f}"


def summarize(
    questions: list[Question],
    results: "dict[str, A0Result]",
    grades: dict[str, float] | None,
) -> str:
    ran = [results[q.id] for q in questions if q.id in results]
    failed = [r for r in ran if r.error is not None]
    latencies = [r.latency_ms for r in ran if r.error is None and r.latency_ms is not None]
    lines = [
        "# Tóm tắt A0",
        "",
        f"- Số câu: {len(questions)}",
        f"- Chưa chạy: {len(questions) - len(ran)} câu",
        f"- Câu lỗi: {len(failed)}",
    ]
    if latencies:
        lines.append(
            f"- Độ trễ (ms) trên câu thành công: p50: {_fmt(percentile(latencies, 50))}, "
            f"p95: {_fmt(percentile(latencies, 95))}"
        )
    unrun = [f"- {q.id}: chưa chạy" for q in questions if q.id not in results]
    if unrun:
        lines += ["", *unrun]
    lines.append("")
    if not grades:
        lines.append("Độ đúng: chưa chấm.")
        return "\n".join(lines) + "\n"
    graded = [q for q in questions if q.id in grades]
    overall = sum(grades[q.id] for q in graded) / len(graded)
    lines += [f"Độ đúng chung: {overall:.2f} ({len(graded)} câu đã chấm)", ""]
    lines += ["| Loại | Số câu chấm | Độ đúng |", "| --- | --- | --- |"]
    for category in dict.fromkeys(q.category for q in graded):
        scores = [grades[q.id] for q in graded if q.category == category]
        lines.append(f"| {category} | {len(scores)} | {sum(scores) / len(scores):.2f} |")
    return "\n".join(lines) + "\n"
