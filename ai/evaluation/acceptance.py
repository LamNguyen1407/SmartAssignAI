"""Điều kiện đạt M1: ba tiêu chí của spec, mỗi tiêu chí đạt / không đạt / chưa xác định."""

import argparse
import json
import re
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from evaluation.a2_runner import A2Result, is_fake_model
from evaluation.dataset import Question, load_dataset
from evaluation.metrics import bootstrap_diff_ci, citation_stats, mean_or_none
from evaluation.report_m1 import RunData, _per_question, _usable_grades, load_run

DEFAULT_COVERAGE_THRESHOLDS = (
    Path(__file__).resolve().parents[1] / "tests" / "readers" / "coverage_thresholds.json"
)
_README_SHA = re.compile(r"datasetSha256:\s*([0-9a-fA-F]{64})")
__all__ = ["Check", "evaluate_m1", "fake_run_reason", "is_fake_model", "main"]


@dataclass(frozen=True)
class Check:
    name: str
    passed: bool | None  # None: chưa xác định được
    detail: str


def _has_fake(models: Sequence[str] | None) -> bool:
    return not models or any(is_fake_model(m) for m in models)


def fake_run_reason(run: RunData) -> str | None:
    if run.kind == "a2" and _has_fake(run.run_meta.get("servedModels")):
        return f"model giả: {run.label} servedModels"
    judge = run.judge_meta
    if judge is not None and (
        judge.get("fakeScore") is not None
        or any(is_fake_model(m) for m in judge.get("judgeModelsServed") or [])
    ):
        return f"model giả: {run.label} judge"
    return None


def _a0_sha(a0: RunData, given: str | None) -> str | None:
    if given:
        return given
    if a0.readme_path is None:
        return None
    match = _README_SHA.search(a0.readme_path.read_text(encoding="utf-8"))
    return match.group(1) if match else None


def _in_split(questions: Sequence[Question], split: str) -> list[Question]:
    return [q for q in questions if q.split == split]


def _incomplete(
    split: str, questions: Sequence[Question], a0: RunData, a2_runs: Sequence[RunData]
) -> str | None:
    """Câu của tập `split` thiếu kết quả không lỗi đã chấm ở A0 hoặc ở một lần A2."""
    scope = _in_split(questions, split)
    parts = []
    for run in (a0, *a2_runs):
        graded = _usable_grades(scope, run)
        missing = [q.id for q in scope if q.id not in graded]
        if missing:
            parts.append(f"{run.label}: {', '.join(missing)}")
    if not parts:
        return None
    return f"câu {split} lỗi, chưa chạy hoặc chưa chấm ({'; '.join(parts)}): không so"


def _correctness(
    thresholds: dict,
    questions: Sequence[Question],
    a0: RunData,
    a2_runs: Sequence[RunData],
    a0_dataset_sha256: str | None,
    incomplete: str | None,
) -> Check:
    name = "correctness_vs_a0"
    split = thresholds["split"]
    sha = _a0_sha(a0, a0_dataset_sha256)
    if sha is None:
        return Check(
            name,
            None,
            "A0 không có mã băm bộ câu hỏi (README.md hoặc --a0-dataset-sha256): không so",
        )
    other = [r.label for r in a2_runs if r.run_meta.get("datasetSha256") not in (None, sha)]
    if other:
        return Check(
            name,
            False,
            f"A0 và A2 ({', '.join(other)}) chạy trên bộ câu hỏi khác nhau (mã băm khác)",
        )
    if any(r.run_meta.get("datasetSha256") is None for r in a2_runs):
        return Check(name, None, "run.json của A2 không có datasetSha256: không so")
    wrong = [r.label for r in a2_runs if r.run_meta.get("split") != split]
    if wrong:
        return Check(name, None, f"lần chạy A2 ({', '.join(wrong)}) không phải tập {split}")
    if incomplete:
        return Check(name, None, incomplete)
    scope = _in_split(questions, split)
    a0_scores = list(_per_question(scope, [a0]).values())
    a2_scores = list(_per_question(scope, a2_runs).values())
    if not a0_scores or not a2_scores:
        return Check(name, None, "chưa có điểm chấm của A0 hoặc A2 trên tập " + split)
    a0_mean, a2_mean = sum(a0_scores) / len(a0_scores), sum(a2_scores) / len(a2_scores)
    low, high = bootstrap_diff_ci(a0_scores, a2_scores)
    detail = (
        f"A2 {a2_mean:.2f} (n={len(a2_scores)}) so với A0 {a0_mean:.2f} (n={len(a0_scores)}); "
        f"hiệu số {a2_mean - a0_mean:+.2f}, CI 95 % {low:+.2f} đến {high:+.2f}"
    )
    return Check(name, a2_mean >= a0_mean, detail)


def _citation_rate(
    thresholds: dict,
    questions: Sequence[Question],
    a2_runs: Sequence[RunData],
    threshold_run_meta: dict | None,
    incomplete: str | None,
) -> Check:
    name = "citation_valid_rate"
    minimum = thresholds.get("citationValidRateMin")
    if minimum is None:
        return Check(name, None, "ngưỡng citationValidRateMin chưa đặt")
    if not thresholds.get("setFromRun"):
        return Check(name, None, "setFromRun chưa đặt: không biết ngưỡng suy ra từ lần chạy nào")
    if threshold_run_meta is None or threshold_run_meta.get("split") != "dev":
        return Check(name, None, "lần chạy đặt ngưỡng (setFromRun) thiếu hoặc không phải tập dev")
    split = thresholds["split"]
    wrong = [r.label for r in a2_runs if r.run_meta.get("split") != split]
    if wrong:
        return Check(name, None, f"lần chạy A2 ({', '.join(wrong)}) không phải tập {split}")
    if incomplete:
        return Check(name, None, incomplete)
    scope = _in_split(questions, split)
    rates = [
        valid for run in a2_runs if (valid := citation_stats(scope, _a2(run), None)[0]) is not None
    ]
    rate = mean_or_none(rates)
    if rate is None:
        return Check(name, None, "không có câu answered nào có kết quả")
    return Check(name, rate >= minimum, f"đo {rate:.2f}, ngưỡng {minimum:.2f}")


def _a2(run: RunData) -> dict[str, A2Result]:
    return {i: r for i, r in run.results.items() if isinstance(r, A2Result)}


def _coverage(coverage: dict, thresholds: dict) -> Check:
    problems: list[str] = []
    for fmt, limits in thresholds.items():
        measured = coverage.get(fmt)
        if measured is None:
            problems.append(f"{fmt}: thiếu số đo")
            continue
        for key, limit in limits.items():
            value = measured.get(key)
            if value is None or value < limit:
                problems.append(f"{fmt} {key}: {value} < {limit}")
    if problems:
        return Check("format_coverage", False, "; ".join(problems))
    return Check("format_coverage", True, f"đủ ngưỡng ở {', '.join(thresholds)}")


def evaluate_m1(
    thresholds: dict,
    questions: Sequence[Question],
    a0: RunData,
    a2_runs: Sequence[RunData],
    coverage: dict,
    coverage_thresholds: dict,
    *,
    threshold_run_meta: dict | None,
    a0_dataset_sha256: str | None,
) -> list[Check]:
    reasons = [r for run in (a0, *a2_runs) if (r := fake_run_reason(run))]
    if threshold_run_meta is not None and _has_fake(threshold_run_meta.get("servedModels")):
        reasons.append("model giả: setFromRun servedModels")
    if reasons:
        detail = f"{reasons[0]}: số đo không có nghĩa"
        first = [
            Check("correctness_vs_a0", None, detail),
            Check("citation_valid_rate", None, detail),
        ]
    else:
        incomplete = _incomplete(thresholds["split"], questions, a0, a2_runs)
        first = [
            _correctness(thresholds, questions, a0, a2_runs, a0_dataset_sha256, incomplete),
            _citation_rate(thresholds, questions, a2_runs, threshold_run_meta, incomplete),
        ]
    return [*first, _coverage(coverage, coverage_thresholds)]


def _repo_root() -> Path:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        )
        return Path(out.stdout.strip())
    except (OSError, subprocess.SubprocessError):
        return Path.cwd()


def _verdict(passed: bool | None) -> str:
    return {True: "đạt", False: "KHÔNG đạt", None: "chưa xác định"}[passed]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.acceptance")
    parser.add_argument("--thresholds", type=Path, required=True)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--a0", type=Path, required=True)
    parser.add_argument("--a2", type=Path, action="append", required=True)
    parser.add_argument("--coverage", type=Path, required=True)
    parser.add_argument("--coverage-thresholds", type=Path, default=DEFAULT_COVERAGE_THRESHOLDS)
    parser.add_argument("--a0-dataset-sha256")
    args = parser.parse_args(argv)

    thresholds = json.loads(args.thresholds.read_text("utf-8"))
    set_from = thresholds.get("setFromRun")
    meta_path = _repo_root() / set_from / "run.json" if set_from else None
    threshold_run_meta = (
        json.loads(meta_path.read_text("utf-8")) if meta_path and meta_path.exists() else None
    )
    a0 = load_run(args.a0, "A0", "a0")
    a2_runs = [load_run(d, d.name, "a2") for d in args.a2]
    checks = evaluate_m1(
        thresholds,
        load_dataset(args.dataset),
        a0,
        a2_runs,
        json.loads(args.coverage.read_text("utf-8")),
        json.loads(args.coverage_thresholds.read_text("utf-8")),
        threshold_run_meta=threshold_run_meta,
        a0_dataset_sha256=args.a0_dataset_sha256,
    )
    print("| Tiêu chí | Kết quả | Chi tiết |\n| --- | --- | --- |")
    for c in checks:
        print(f"| {c.name} | {_verdict(c.passed)} | {c.detail} |")
    if any(c.passed is False for c in checks):
        return 1
    return 3 if any(c.passed is None for c in checks) else 0


if __name__ == "__main__":
    sys.exit(main())
