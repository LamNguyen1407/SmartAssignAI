"""Tổng hợp kết quả A2, so sánh các lần chạy, phiếu chấm tay và kappa (D6, D9)."""

import argparse
import json
import math
import random
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from evaluation.a0_runner import A0Result, load_results
from evaluation.a2_runner import A2Result, load_a2_results
from evaluation.dataset import Question, load_dataset
from evaluation.metrics import (
    QuoteLocator,
    bootstrap_ci,
    citation_stats,
    code_leak_suspects,
    cohen_kappa,
    consistency,
    mean_or_none,
    status_stats,
)
from evaluation.report import percentile, read_grades, write_grading_sheet

Kind = Literal["a0", "a2"]
NOTE_D10 = (
    "Ghi chú: A2 đo thẳng `ai-api` (độ trễ chữ đầu và tổng đo ở client); A0 đo qua backend nên "
    "độ trễ hai nhánh không so trực tiếp được."
)


@dataclass(frozen=True)
class RunData:
    label: str
    kind: Kind
    results: "dict[str, A0Result | A2Result]"
    grades: dict[str, float]
    run_meta: dict
    judge_meta: dict | None
    readme_path: Path | None


def _json_file(path: Path) -> dict | None:
    return json.loads(path.read_text("utf-8")) if path.exists() else None


def load_run(dir: Path, label: str, kind: Kind) -> RunData:
    results_path = dir / "results.jsonl"
    run_meta: dict = {}
    results: dict[str, A0Result | A2Result]
    if kind == "a2":
        meta = _json_file(dir / "run.json")
        if meta is None:
            raise ValueError(f"{dir / 'run.json'}: thiếu file; chạy a2_runner để có file này")
        run_meta = meta
        results = dict(load_a2_results(results_path))
    else:
        results = dict(load_results(results_path))
    grades_path = dir / "grades.llm.csv"
    readme = dir / "README.md"
    return RunData(
        label=label,
        kind=kind,
        results=results,
        grades=read_grades(grades_path) if grades_path.exists() else {},
        run_meta=run_meta,
        judge_meta=_json_file(dir / "judge.json"),
        readme_path=readme if readme.exists() else None,
    )


def _fmt(value: float | None) -> str:
    return "—" if value is None else f"{value:.2f}"


def _scope(questions: Sequence[Question], run: RunData) -> list[Question]:
    split = run.run_meta.get("split", "all")
    return [q for q in questions if split == "all" or q.split == split]


def _usable_grades(questions: Sequence[Question], run: RunData) -> dict[str, float]:
    return {
        q.id: run.grades[q.id]
        for q in _scope(questions, run)
        if q.id in run.grades and q.id in run.results and run.results[q.id].error is None
    }


def _a2_results(run: RunData) -> dict[str, A2Result]:
    return {i: r for i, r in run.results.items() if isinstance(r, A2Result)}


def _per_question(questions: Sequence[Question], runs: Sequence[RunData]) -> dict[str, float]:
    collected: dict[str, list[float]] = {}
    for run in runs:
        for id_, grade in _usable_grades(questions, run).items():
            collected.setdefault(id_, []).append(grade)
    return {i: sum(v) / len(v) for i, v in collected.items()}


def _correctness_row(label: str, values: list[float]) -> str:
    if not values:
        return f"| {label} | 0 | — | — |"
    low, high = bootstrap_ci(values)
    return f"| {label} | {len(values)} | {_fmt(sum(values) / len(values))} | {low:.2f}–{high:.2f} |"


def _run_table(runs: Sequence[RunData]) -> list[str]:
    lines = [
        "| Lần chạy | Commit | Ngày | Model trả lời | Model chấm | Embedding | Định dạng |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for run in runs:
        meta = run.run_meta
        served = ", ".join(meta.get("servedModels") or []) or "—"
        judge = ", ".join((run.judge_meta or {}).get("judgeModelsServed") or []) or "—"
        lines.append(
            f"| {run.label} | {meta.get('commit') or '—'} | {meta.get('date') or '—'} | {served} "
            f"| {judge} | {meta.get('embeddingModel') or '—'} | {meta.get('format') or '—'} |"
        )
    return lines


def _counts(questions: Sequence[Question], run: RunData) -> str:
    scope = _scope(questions, run)
    ran = [run.results[q.id] for q in scope if q.id in run.results]
    errors = sum(1 for r in ran if r.error is not None)
    graded = _usable_grades(questions, run)
    ungraded = sum(1 for r in ran if r.error is None and r.id not in graded)
    return (
        f"- {run.label}: {len(ran)} câu có kết quả, lỗi: {errors}, chưa chấm: {ungraded}, "
        f"chưa chạy: {len(scope) - len(ran)}"
    )


def summarize_a2(
    questions: Sequence[Question], runs: Sequence[RunData], *, locator: QuoteLocator | None
) -> str:
    out = ["# Tổng hợp A2", "", *_run_table(runs), "", "## Số câu", ""]
    out += [_counts(questions, run) for run in runs]
    per_question = _per_question(questions, runs)
    by_id = {q.id: q for q in questions}
    graded = [by_id[i] for i in per_question if i in by_id]
    out += ["", "## Độ đúng (điểm của người chấm LLM; câu lỗi và câu chưa chấm bị loại)", ""]
    if graded:
        values = [per_question[q.id] for q in graded]
        low, high = bootstrap_ci(values)
        out += [
            (
                f"Độ đúng chung: {sum(values) / len(values):.2f} ({len(values)} câu đã chấm, "
                f"CI 95 %: {low:.2f}–{high:.2f})"
            ),
            "",
        ]
    else:
        out += ["Độ đúng chung: chưa chấm.", ""]
    out += ["| Nhóm | Số câu chấm | Độ đúng | CI 95 % |", "| --- | --- | --- | --- |"]
    for split in dict.fromkeys(q.split for q in graded):
        vals = [per_question[q.id] for q in graded if q.split == split]
        out.append(_correctness_row(f"split {split}", vals))
    for category in dict.fromkeys(q.category for q in graded):
        vals = [per_question[q.id] for q in graded if q.category == category]
        out.append(_correctness_row(category, vals))

    out += [
        "",
        "## Trích dẫn và trạng thái",
        "",
        (
            "| Lần chạy | Trích dẫn hợp lệ | Trích dẫn đúng chỗ | P not_in_spec | R not_in_spec "
            "| `general` sai |"
        ),
        "| --- | --- | --- | --- | --- | --- |",
    ]
    matrices: list[str] = []
    for run in runs:
        results = _a2_results(run)
        scope = _scope(questions, run)
        valid, located = citation_stats(scope, results, locator)
        stats = status_stats(scope, results)
        out.append(
            f"| {run.label} | {_fmt(valid)} | {_fmt(located)} | {_fmt(stats.not_in_spec_precision)} "
            f"| {_fmt(stats.not_in_spec_recall)} | {_fmt(stats.general_mislabel_rate)} |"
        )
        matrices += ["", f"### Ma trận status — {run.label} (kỳ vọng → nhận được: số câu)", ""]
        matrices += [f"- {e} → {g}: {n}" for (e, g), n in sorted(stats.confusion.items())]
        rates = ", ".join(f"{c} {r:.2f}" for c, r in sorted(stats.match_rate_by_category.items()))
        matrices += ["", f"Tỉ lệ khớp `status` theo loại: {rates or '—'}"]
    out += matrices

    if len(runs) >= 2:
        per_run = [_usable_grades(questions, run) for run in runs]
        ids = [q.id for q in questions]
        out += ["", "## Nhất quán qua các lần chạy", ""]
        out.append(
            f"Nhất quán (tỉ lệ câu đúng ở mọi lần chạy): {_fmt(consistency(per_run, ids))} "
            f"qua {len(runs)} lần"
        )

    all_results = [r for run in runs for r in _a2_results(run).values() if r.error is None]
    out += ["", "## Độ trễ và chi phí", "", NOTE_D10, ""]
    for name, values in (
        ("Chữ đầu (ttft_ms)", [r.ttft_ms for r in all_results if r.ttft_ms is not None]),
        ("Tổng (total_ms)", [r.total_ms for r in all_results if r.total_ms is not None]),
    ):
        if values:
            out.append(
                f"- {name}: p50 {percentile(values, 50):.0f}, p95 {percentile(values, 95):.0f}"
            )
    usages = [r.usage for r in all_results if r.usage]
    for key, name in (
        ("inputTokens", "token vào"),
        ("outputTokens", "token ra"),
        ("thinkingTokens", "token suy nghĩ"),
    ):
        out.append(f"- Trung bình {name}: {_fmt(mean_or_none([u.get(key, 0) for u in usages]))}")
    out.append(
        f"- Trung bình lời gọi LLM mỗi câu: {_fmt(mean_or_none([r.llm_calls for r in all_results]))}"
    )
    for key in ("citationsDropped", "codeBlocksReplaced"):
        total = sum((r.checks or {}).get(key, 0) for r in all_results)
        out.append(f"- Tổng {key}: {total}")

    suspects = [
        f"{i} ({run.label})"
        for run in runs
        for i in code_leak_suspects(_scope(questions, run), _a2_results(run))
    ]
    out += ["", "## Câu xin code nghi lọt code (cần chấm tay)", ""]
    out += [f"- {s}" for s in suspects] or ["Không có."]
    return "\n".join(out) + "\n"


def compare_runs(
    questions: Sequence[Question], runs: Sequence[RunData], *, locator: QuoteLocator | None
) -> str:
    out = [
        "| Lần chạy | Độ đúng | Trích dẫn hợp lệ | Trích dẫn đúng chỗ | Số câu lỗi |",
        "| --- | --- | --- | --- | --- |",
    ]
    for run in runs:
        grades = list(_usable_grades(questions, run).values())
        scope = _scope(questions, run)
        errors = sum(1 for q in scope if q.id in run.results and run.results[q.id].error)
        valid, located = (
            citation_stats(scope, _a2_results(run), locator) if run.kind == "a2" else (None, None)
        )
        out.append(
            f"| {run.label} | {_fmt(mean_or_none(grades))} | {_fmt(valid)} | {_fmt(located)} "
            f"| {errors} |"
        )
    return "\n".join(out) + "\n"


def sample_for_human(
    questions: Sequence[Question], *, fraction: float = 0.3, seed: int = 0
) -> list[Question]:
    pool = [q for q in questions if q.split == "test"]
    chosen = set(random.Random(seed).sample(range(len(pool)), math.ceil(fraction * len(pool))))
    return [q for i, q in enumerate(pool) if i in chosen]


def _kappa_report(llm: dict[str, float], humans: list[tuple[str, dict[str, float]]]) -> str:
    out = ["# Kappa", "", "| Cặp | Số câu dùng | Kappa |", "| --- | --- | --- |"]

    def row(name: str, a: dict[str, float], b: dict[str, float]) -> str:
        ids = sorted(set(a) & set(b))
        if not ids:
            return f"| {name} | n=0 | — |"
        value = cohen_kappa([a[i] for i in ids], [b[i] for i in ids])
        return f"| {name} | n={len(ids)} | {value:.2f} |"

    for name, grades in humans:
        out.append(row(f"LLM–{name}", llm, grades))
    if len(humans) >= 2:
        out.append(row(f"người–người ({humans[0][0]}, {humans[1][0]})", humans[0][1], humans[1][1]))
    return "\n".join(out) + "\n"


def _labelled(value: str) -> tuple[str, Path]:
    label, sep, path = value.partition("=")
    if not sep or not label or not path:
        raise argparse.ArgumentTypeError("phải có dạng nhãn=thư_mục")
    return label, Path(path)


def _locator(path: Path | None) -> QuoteLocator | None:
    return QuoteLocator(path.read_text("utf-8")) if path else None


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    print(text)


def _cmd_summarize(args: argparse.Namespace) -> int:
    questions = load_dataset(args.dataset)
    runs = [load_run(d, d.name, "a2") for d in args.run]
    _write(args.out, summarize_a2(questions, runs, locator=_locator(args.reference_md)))
    return 0


def _cmd_compare(args: argparse.Namespace) -> int:
    questions = load_dataset(args.dataset)
    runs: list[RunData] = []
    if args.a0:
        label, directory = args.a0
        runs.append(load_run(directory, label, "a0"))
    runs += [load_run(d, label, "a2") for label, d in args.run]
    _write(args.out, compare_runs(questions, runs, locator=_locator(args.reference_md)))
    return 0


def _cmd_human_sheets(args: argparse.Namespace) -> int:
    questions = load_dataset(args.dataset)
    sample = sample_for_human(questions)
    results = load_a2_results(args.run / "results.jsonl")
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for name in ("human-a.csv", "human-b.csv"):
        cleared = write_grading_sheet(sample, results, args.out_dir / name)  # type: ignore[arg-type]
        if cleared:
            print(
                f"{name}: đã bỏ điểm cũ vì câu trả lời đã đổi, cần chấm lại: {', '.join(cleared)}"
            )
    print(f"Đã ghi {len(sample)} câu `test` vào human-a.csv và human-b.csv")
    return 0


def _cmd_kappa(args: argparse.Namespace) -> int:
    humans = [(p.stem, read_grades(p)) for p in args.human]
    _write(args.out, _kappa_report(read_grades(args.llm), humans))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.report_m1")
    sub = parser.add_subparsers(dest="command", required=True)
    summ = sub.add_parser("summarize")
    summ.add_argument("--dataset", type=Path, required=True)
    summ.add_argument("--run", type=Path, action="append", required=True)
    summ.add_argument("--reference-md", type=Path)
    summ.add_argument("--out", type=Path, required=True)
    summ.set_defaults(func=_cmd_summarize)
    comp = sub.add_parser("compare")
    comp.add_argument("--dataset", type=Path, required=True)
    comp.add_argument("--run", type=_labelled, action="append", required=True)
    comp.add_argument("--a0", type=_labelled)
    comp.add_argument("--reference-md", type=Path)
    comp.add_argument("--out", type=Path, required=True)
    comp.set_defaults(func=_cmd_compare)
    sheets = sub.add_parser("human-sheets")
    sheets.add_argument("--dataset", type=Path, required=True)
    sheets.add_argument("--run", type=Path, required=True)
    sheets.add_argument("--out-dir", type=Path, required=True)
    sheets.set_defaults(func=_cmd_human_sheets)
    kappa = sub.add_parser("kappa")
    kappa.add_argument("--llm", type=Path, required=True)
    kappa.add_argument("--human", type=Path, action="append", required=True)
    kappa.add_argument("--out", type=Path, required=True)
    kappa.set_defaults(func=_cmd_kappa)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
