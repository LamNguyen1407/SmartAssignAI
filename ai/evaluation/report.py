"""Phiếu chấm điểm và bản tổng hợp cho lượt chạy A0."""

import csv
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


def read_grades(path: Path) -> dict[str, float]:
    grades: dict[str, float] = {}
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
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


def write_grading_sheet(
    questions: list[Question], results: "dict[str, A0Result]", path: Path
) -> None:
    kept = read_grades(path) if path.exists() else {}
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(SHEET_COLUMNS)
        for q in questions:
            result = results.get(q.id)
            answer = ""
            if result is not None:
                answer = result.answer if result.answer is not None else f"[LỖI] {result.error}"
            score = kept.get(q.id)
            writer.writerow(
                [q.id, q.category, q.question, q.reference_answer, answer]
                + ["" if score is None else f"{score:g}"]
            )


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
        f"- Chưa chạy: {len(questions) - len(ran)} câu (chưa chạy)",
        f"- Câu lỗi: {len(failed)}",
    ]
    if latencies:
        lines.append(
            f"- Độ trễ (ms) trên câu thành công: p50: {_fmt(percentile(latencies, 50))}, "
            f"p95: {_fmt(percentile(latencies, 95))}"
        )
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
    for q in questions:
        if q.id not in results:
            lines.append(f"\n- {q.id}: chưa chạy")
    return "\n".join(lines) + "\n"
