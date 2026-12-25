import json
from pathlib import Path

import pytest

from evaluation.review_stats import main, summarize_reviews


def event(name: str, request: str = "r1", **fields: object) -> str:
    return json.dumps({"level": "INFO", "event": name, "requestId": request, **fields})


def reviewed(outcome: str, latency: int, request: str = "r1") -> str:
    return event("code_block_reviewed", request, outcome=outcome, latencyMs=latency)


LOG = [
    reviewed("allow", 100),
    reviewed("allow", 200),
    reviewed("block", 300, "r2"),
    reviewed("timeout", 400, "r3"),
    "Traceback (most recent call last):",
    event("answer_finished", status="answered", blocksReviewed=2, blocksReplaced=0),
    event("answer_finished", "r4", status="answered", blocksReviewed=0, blocksReplaced=0),
]


def test_review_stats_counts_outcomes() -> None:
    stats = summarize_reviews(LOG)
    assert (stats.reviews, stats.allowed, stats.refused, stats.failed) == (4, 2, 1, 1)
    assert stats.failed_rate == 0.25
    assert (stats.latency_ms_p50, stats.latency_ms_p95) == (250, pytest.approx(385))
    assert (stats.answers_reviewed, stats.answers_total, stats.skipped_lines) == (1, 2, 1)


def test_review_stats_of_a_log_without_reviews() -> None:
    stats = summarize_reviews(["3", "", event("retrieval_done")])
    assert stats.reviews == stats.answers_total == 0 and stats.skipped_lines == 1
    assert stats.failed_rate is None and stats.latency_ms_p95 is None


def test_cli_merges_log_files(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    paths = [tmp_path / "a.log", tmp_path / "b.log"]
    paths[0].write_text("\n".join(LOG[:3]), "utf-8")
    paths[1].write_text("\n".join(LOG[3:]), "utf-8")
    assert main([arg for path in paths for arg in ("--log", str(path))]) == 0
    out = capsys.readouterr().out
    assert "| reviews | 4 |" in out and "| failedRate | 0.250 |" in out


def test_cli_reports_a_missing_file(tmp_path: Path) -> None:
    assert main(["--log", str(tmp_path / "none.log")]) == 2
