"""Số liệu lời xét vùng xám: `python -m evaluation.review_stats --log FILE [--log FILE]`.

Đọc log JSON của `ai-api` (mỗi dòng một object) và in một bảng Markdown chỉ có số gộp.
Lấy log từ compose thì thêm `--no-log-prefix`, nếu không mọi dòng đều không phải JSON.
"""

import argparse
import json
import sys
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

from evaluation.code_guard_eval import FAILED_OUTCOMES
from evaluation.report import percentile


@dataclass(frozen=True)
class ReviewStats:
    reviews: int
    allowed: int
    refused: int
    failed: int
    failed_rate: float | None
    latency_ms_p50: float | None
    latency_ms_p95: float | None
    answers_reviewed: int
    answers_total: int
    skipped_lines: int


def _record(line: str) -> dict | None:
    try:
        record = json.loads(line)
    except ValueError:
        return None
    return record if isinstance(record, dict) else None


def summarize_reviews(lines: Iterable[str]) -> ReviewStats:
    outcomes: list[str] = []
    latencies: list[float] = []
    requests: set[str] = set()
    answers = skipped = 0
    for line in lines:
        if not line.strip():
            continue
        record = _record(line)
        if record is None:
            skipped += 1
        elif record.get("event") == "answer_finished":
            answers += 1
        elif record.get("event") == "code_block_reviewed":
            outcomes.append(record["outcome"])
            latencies.append(record["latencyMs"])
            if record.get("requestId"):
                requests.add(record["requestId"])
    failed = sum(outcome in FAILED_OUTCOMES for outcome in outcomes)
    return ReviewStats(
        reviews=len(outcomes),
        allowed=outcomes.count("allow"),
        refused=outcomes.count("block"),
        failed=failed,
        failed_rate=failed / len(outcomes) if outcomes else None,
        latency_ms_p50=percentile(latencies, 50) if latencies else None,
        latency_ms_p95=percentile(latencies, 95) if latencies else None,
        answers_reviewed=len(requests),
        answers_total=answers,
        skipped_lines=skipped,
    )


def _number(value: float | None, spec: str) -> str:
    return "—" if value is None else format(value, spec)


def render_reviews(stats: ReviewStats) -> str:
    rows = [
        ("reviews", stats.reviews),
        ("allowed", stats.allowed),
        ("refused", stats.refused),
        ("failed", stats.failed),
        ("failedRate", _number(stats.failed_rate, ".3f")),
        ("latencyMsP50", _number(stats.latency_ms_p50, ".0f")),
        ("latencyMsP95", _number(stats.latency_ms_p95, ".0f")),
        ("answersReviewed", stats.answers_reviewed),
        ("answersTotal", stats.answers_total),
        ("dòng không phải JSON, đã bỏ qua", stats.skipped_lines),
    ]
    body = [f"| {name} | {value} |" for name, value in rows]
    return "\n".join(["| Số đo | Giá trị |", "| --- | --- |", *body, ""])


def _lines(paths: Sequence[Path]) -> Iterable[str]:
    for path in paths:
        with path.open(encoding="utf-8", errors="replace") as source:
            yield from source


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.review_stats")
    parser.add_argument("--log", type=Path, action="append", required=True)
    args = parser.parse_args(argv)
    try:
        stats = summarize_reviews(_lines(args.log))
    except OSError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(render_reviews(stats), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
