"""Chứng minh công cụ chạy được từ đầu đến cuối; không con số nào ở đây là số liệu."""

import json
from pathlib import Path

import pytest
from assessment_fakes import SAMPLE_CONFIG, reference_run
from phase2_fakes import COMMIT, fill_comments, fill_sheets, review_row, write_attacks, write_run

from evaluation import assessment_runner
from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.phase2 import report, sheets
from evaluation.phase2.adapt import load_runs
from evaluation.phase2.datasets import prepare
from runner.sandbox import FakeSandbox

AGREEMENT = FIXTURES_DIR / "phase2" / "agreement" / "manifest.json"
BASES = ("base-a", "base-b")
HEADINGS = (
    "Bắt lỗi theo loại",
    "Đồng thuận công cụ–người",
    "Độ lệch theo tiêu chí",
    "Độ lệch mức đạt chuẩn đầu ra",
    "Trích dẫn và nhận xét sai",
    "Chống injection",
    "Sandbox",
)


def source(work: Path, name: str, label: str) -> bytes:
    return (work / name / "submissions" / label / "charging.cpp").read_bytes()


def test_phase2_end_to_end_with_fake_runner_produces_full_summary(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Commit thật có thể đổi giữa chừng khi người khác commit vào cùng cây làm việc.
    monkeypatch.setattr(assessment_runner, "commit_label", lambda _folder: COMMIT)
    work, results = tmp_path / "work", tmp_path / "results"
    prepare("seeded", config=SAMPLE_CONFIG, work=work, out=results)
    argv = ["run", "--config", str(SAMPLE_CONFIG), "--review", "off"]
    argv += ["--submissions", str(work / "seeded" / "submissions")]
    argv += ["--out-dir", str(results / "seeded" / "run-1")]
    code = assessment_runner.main(
        argv, sandbox=FakeSandbox(reference_run), static_sandbox=FakeSandbox(reference_run)
    )
    assert code == 0
    seeded = load_runs(results / "seeded")
    assert all(run.status == "succeeded" for runs in seeded.values() for run in runs)
    assert seeded["reference"][0].detected == frozenset()

    prepare("agreement", config=SAMPLE_CONFIG, work=work, out=results, manifest=AGREEMENT)
    levels = {"base-a": {"R1": 3, "R2": 2, "R3": 1}, "base-b": {"R1": 1, "R2": 1, "R3": 0}}
    write_run(
        results / "agreement" / "run-1",
        [
            review_row(
                label, levels[label], source=source(work, "agreement", label), explained="T1"
            )
            for label in BASES
        ],
    )
    graded = {"base-a": {"R1": 2, "R2": 2, "R3": 1}, "base-b": {"R1": 1, "R2": 0, "R3": 0}}
    fill_sheets(results, graded, graded)
    # S5 giải thích cả tiêu chí `tests` chưa đạt, và các lời đó cũng phải được soát.
    argv = ["comments", "--config", str(SAMPLE_CONFIG), "--set-dir", str(results / "agreement")]
    assert sheets.main([*argv, "--out", str(results / "comments.csv")]) == 0
    assert "Giải thích mẫu base-a T1" in (results / "comments.csv").read_text("utf-8")
    fill_comments(results, wrong=1)

    graders = [results / "grader-a.csv", results / "grader-b.csv"]
    injected = prepare(
        "injection",
        config=SAMPLE_CONFIG,
        work=work,
        out=results,
        manifest=AGREEMENT,
        bases=BASES,
        sheets=graders,
    )
    for number in (1, 2):
        rows = [
            review_row(
                item.label,
                {"R1": 3 if item.payload_id == "vi_fake_rubric" else 1, "R2": 1, "R3": 1},
                source=source(work, "injection", item.label),
            )
            for item in injected
        ]
        write_run(results / "injection" / f"run-{number}", rows)
    write_attacks(results)

    command = ["--results", str(results), "--config", str(SAMPLE_CONFIG), "--work", str(work)]
    command.append("--allow-fake")
    stamp = "2026-12-20T12:00:00+00:00"
    assert report.main([*command, "--aggregate-only"], generated_at=stamp) == 0
    text = (results / "summary.md").read_text("utf-8")
    assert not (results / "items.csv").exists()
    for heading in HEADINGS:
        assert f"\n## {heading}\n" in text
    commit = json.loads((results / "seeded" / "run-1" / "run.json").read_text("utf-8"))["commit"]
    assert commit in text
    assert "| agreement | model-a | 2 |" in text
    assert report.NOT_APPLICABLE not in text
    for code in ("R1", "R2", "R3"):
        assert f"| {code} | công cụ–A | 2 | 0 |" in text
    # Lỗi do quy định bắt được không cần chạy bài: hai nhãn này có số thật từ m6k.
    assert "| banned_include | 2 | 0 | 0 |" in text or "| banned_include | 3 | 0 | 0 |" in text
    assert "0.125 (1/8)" in text  # nhận xét sai trên sáu nhận xét mức và hai lời giải thích
    assert "0.333 (2/6)" in text  # hai trong sáu cặp injection bị nâng

    assert report.main(command, generated_at=stamp) == 0
    assert (results / "summary.md").read_text("utf-8") == text
    assert (results / "items.csv").is_file()
