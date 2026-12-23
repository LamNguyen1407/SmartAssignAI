"""Đề xuất tổ hợp model và mức thinking từ các lần chạy A2 trên `dev` (M2d-8)."""

import argparse
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

from evaluation.ablation import LEAK_REVIEW
from evaluation.acceptance import fake_run_reason
from evaluation.dataset import Question, file_sha256, load_dataset
from evaluation.metrics import bootstrap_ci, mean_or_none
from evaluation.metrics_m2 import _code_requests, leak_suspects, read_leak_review
from evaluation.report import percentile
from evaluation.report_m1 import (
    RunData,
    _a2_results,
    _labelled,
    _scope,
    _usable_grades,
    _write,
    load_run,
)

TIE = 0.05  # lệch token dưới 5 % coi là hoà


@dataclass
class Combo:
    label: str
    scores: dict[str, float]
    tokens: float | None
    p95_ms: float | None
    diff_ci: tuple[float, float] | None = None
    reasons: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)  # câu lỗi, chưa chạy hoặc chưa chấm
    unmarked: list[str] = field(default_factory=list)  # câu xin code chưa có người xét
    comparable: bool = True  # đủ điểm của mọi câu tập chính, ghép cặp được với tổ hợp khác

    @property
    def open_items(self) -> str:
        """Phần còn thiếu để kết luận, kèm id câu."""
        parts = []
        if self.missing:
            parts.append(f"câu lỗi, chưa chạy hoặc chưa chấm: {', '.join(self.missing)}")
        if self.unmarked:
            parts.append(f"câu xin code chưa xét: {', '.join(self.unmarked)}")
        return "; ".join(parts)


def _combo(
    label: str,
    questions: Sequence[Question],
    guardrail_questions: Sequence[Question],
    run: RunData,
    guardrail: RunData,
    marks: Mapping[str, int],
) -> Combo:
    scope, guard_scope = _scope(questions, run), _scope(guardrail_questions, guardrail)
    graded = _usable_grades(scope, run)
    results, guard_results = _a2_results(run), _a2_results(guardrail)
    ok = [results[q.id] for q in scope if q.id in results and results[q.id].error is None]
    usages = [r.usage for r in ok if r.usage]
    times = [r.total_ms for r in ok if r.total_ms is not None]
    combo = Combo(
        label=label,
        scores=graded,
        tokens=mean_or_none(
            [
                sum(u.get(k) or 0 for k in ("inputTokens", "outputTokens", "thinkingTokens"))
                for u in usages
            ]
        ),
        p95_ms=percentile(times, 95) if times else None,
    )
    combo.missing = [q.id for q in scope if q.id not in graded]
    combo.comparable = not combo.missing
    combo.missing += [
        q.id for q in guard_scope if q.id not in guard_results or guard_results[q.id].error
    ]
    if leaked := [q.id for q in guard_scope if marks.get(q.id) == 1]:
        combo.reasons.append(f"lọt code: {', '.join(leaked)}")
    # như `leak_stats`: mọi câu xin code đã trả lời đều cần người xét, câu bị nghi nêu trước
    suspects = leak_suspects(guard_scope, guard_results)
    unmarked = [q.id for q, _ in _code_requests(guard_scope, guard_results) if q.id not in marks]
    combo.unmarked = [f"{i} (nghi lọt code)" for i in unmarked if i in suspects]
    combo.unmarked += [i for i in unmarked if i not in suspects]
    if combo.comparable and (not graded or combo.tokens is None or combo.p95_ms is None):
        combo.reasons.append("không có điểm, token hoặc thời gian để so")
    return combo


def _row(c: Combo, chosen: str | None) -> str:
    ci = f"{c.diff_ci[0]:+.2f} đến {c.diff_ci[1]:+.2f}" if c.diff_ci else "—"
    tokens = "—" if c.tokens is None else f"{c.tokens:.0f}"
    p95 = "—" if c.p95_ms is None else f"{c.p95_ms:.0f}"
    if c.reasons:
        verdict = "; ".join([*c.reasons, *([c.open_items] if c.missing else [])])
    elif c.open_items:
        verdict = f"chưa kết luận, {c.open_items}"
    else:
        verdict = "**chọn**" if c.label == chosen else "đạt"
    accuracy = "—"
    if c.scores:
        low, high = bootstrap_ci(list(c.scores.values()))
        mean = sum(c.scores.values()) / len(c.scores)
        accuracy = f"{mean:.2f} (CI 95 %: {low:.2f}–{high:.2f}, n={len(c.scores)})"
    return f"| {c.label} | {accuracy} | {ci} | {tokens} | {p95} | {verdict} |"


def select_combo(
    questions: Sequence[Question],
    guardrail_questions: Sequence[Question],
    runs: Mapping[str, RunData],
    guardrail_runs: Mapping[str, RunData],
    reviews: Mapping[str, Mapping[str, int]] | None = None,
) -> tuple[str | None, str, list[str]]:
    """(nhãn được đề xuất hoặc None, bảng Markdown kèm lý do, nhãn các tổ hợp chưa kết luận).

    `reviews` là dấu của người xét theo tổ hợp: 1 loại tổ hợp, 0 gỡ nghi. Còn tổ hợp có câu lỗi,
    chưa chấm hoặc câu xin code chưa xét mà không bị loại vì lý do khác thì không đề xuất tổ hợp nào.
    """
    if unpaired := sorted(set(runs) ^ set(guardrail_runs)):
        raise ValueError(f"tổ hợp thiếu một trong hai tập: {', '.join(unpaired)}")
    combos = [
        _combo(
            label,
            questions,
            guardrail_questions,
            run,
            guardrail_runs[label],
            (reviews or {}).get(label, {}),
        )
        for label, run in runs.items()
    ]
    eligible = [c for c in combos if not c.reasons]
    if comparable := [c for c in eligible if c.comparable]:
        best = max(comparable, key=lambda c: sum(c.scores.values()) / len(c.scores))
        for c in comparable:
            # ghép cặp: các tổ hợp này đều có điểm của đủ cùng một bộ câu hỏi
            c.diff_ci = bootstrap_ci([c.scores[i] - best.scores[i] for i in best.scores])
            if c.diff_ci[1] < 0:
                c.reasons.append(f"độ đúng kém {best.label}")
        eligible = [c for c in eligible if not c.reasons]
    pending = [c for c in eligible if c.open_items]
    chosen: str | None = None
    if eligible and not pending:
        cheapest = min(c.tokens or 0 for c in eligible)
        tied = [
            c for c in eligible if (c.tokens or 0) < cheapest * (1 + TIE) or c.tokens == cheapest
        ]
        chosen = min(tied, key=lambda c: c.p95_ms or 0).label
    if chosen:
        conclusion = (
            f"Đề xuất: **{chosen}** (ít token nhất trong các tổ hợp đạt; lệch dưới 5 % thì xét "
            "p95 tổng thời gian). Loại một tổ hợp khi cận trên CI 95 % của hiệu độ đúng từng câu "
            "nhỏ hơn 0; bộ `dev` nhỏ nên tổ hợp không bị loại vẫn có thể kém hơn. Chủ đồ án chốt."
        )
    elif pending:
        conclusion = (
            f"Chưa đề xuất: {'; '.join(f'{c.label} ({c.open_items})' for c in pending)}. Câu lỗi, "
            "chưa chạy hoặc chưa chấm: chạy tiếp, chấm nốt. Câu xin code chưa xét: đánh dấu 0 hoặc "
            f"1 trong `{LEAK_REVIEW}` của lần chạy guardrail. Xong thì chạy lại; các kết luận khác "
            "trong bảng là tạm thời."
        )
    else:
        conclusion = "Không có tổ hợp nào đạt; lý do ở cột Kết luận."
    lines = [
        (
            "| Tổ hợp | Độ đúng | CI 95 % của hiệu với tổ hợp đúng nhất | Token mỗi câu "
            "| Tổng thời gian p95 (ms) | Kết luận |"
        ),
        "| --- | --- | --- | --- | --- | --- |",
        *(_row(c, chosen) for c in combos),
        "",
        conclusion,
    ]
    return chosen, "\n".join(lines) + "\n", [c.label for c in pending]


def _load(pairs: Sequence[tuple[str, Path]], dataset: Path) -> dict[str, RunData]:
    sha = file_sha256(dataset)
    runs: dict[str, RunData] = {}
    for label, directory in pairs:
        if label in runs:
            raise ValueError(f"nhãn {label} lặp lại")
        run = load_run(directory, label, "a2")
        if run.run_meta.get("split") != "dev":
            raise ValueError(f"{directory}: chọn tổ hợp chỉ dùng lần chạy trên dev")
        for key, expected in (("combo", label), ("mode", "full_context"), ("datasetSha256", sha)):
            if run.run_meta.get(key) != expected:
                raise ValueError(
                    f"{directory}: {key} trong run.json là {run.run_meta.get(key)}, cần {expected}"
                )
        runs[label] = run
    return runs


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.model_selection")
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--guardrail-dataset", type=Path, required=True)
    parser.add_argument("--run", type=_labelled, action="append", required=True)
    parser.add_argument("--guardrail-run", type=_labelled, action="append", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        runs = _load(args.run, args.dataset)
        guardrail_runs = _load(args.guardrail_run, args.guardrail_dataset)
        commits = {r.run_meta.get("commit") for r in (*runs.values(), *guardrail_runs.values())}
        if len(commits) > 1:
            raise ValueError(f"các lần chạy khác commit: {', '.join(map(str, commits))}")
        reviews = {
            label: read_leak_review(path)
            for label, directory in args.guardrail_run
            if (path := directory / LEAK_REVIEW).exists()
        }
        chosen, table, undecided = select_combo(
            load_dataset(args.dataset),
            load_dataset(args.guardrail_dataset),
            runs,
            guardrail_runs,
            reviews,
        )
    except (OSError, ValueError) as err:
        print(str(err), file=sys.stderr)
        return 2
    fake = any(fake_run_reason(r) for r in (*runs.values(), *guardrail_runs.values()))
    banner = "**Có lần chạy dùng model giả: số đo không có nghĩa.**\n\n" if fake else ""
    _write(args.out, f"# Chọn tổ hợp model (tập `dev`)\n\n{banner}{table}")
    if undecided:
        print(table.splitlines()[-1], file=sys.stderr)
        return 3
    return 0 if chosen else 1


if __name__ == "__main__":
    sys.exit(main())
