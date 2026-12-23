"""Bảng ablation ba nhánh A0, A1, A2 sinh từ `manifest.json`, và kiểm tra trước khi báo cáo."""

import argparse
import hashlib
import json
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

from evaluation.a0_runner import A0Result
from evaluation.a2_runner import A2Result, is_fake_model
from evaluation.acceptance import _a0_sha, _in_split, fake_run_reason
from evaluation.code_guard_eval import GuardPR, pr_table
from evaluation.dataset import Question, load_dataset
from evaluation.faithfulness import read_faithfulness
from evaluation.metrics import (
    QuoteLocator,
    bootstrap_ci,
    bootstrap_diff_ci,
    citation_stats,
    consistency,
    mean_or_none,
    status_stats,
)
from evaluation.metrics_m2 import (
    RetrievalStats,
    code_leak_rate,
    injection_successes,
    read_leak_review,
    retrieval_stats,
    write_leak_review_sheet,
)
from evaluation.report import percentile
from evaluation.report_m1 import (
    RunData,
    _a2_results,
    _fmt,
    _json_file,
    _locator,
    _per_question,
    _scope,
    _usable_grades,
    _write,
    load_run,
)

BRANCHES = {"A0": "A0 bản cũ", "A1": "A1 retrieval", "A2": "A2 full_context"}
MODES = {"A1": "retrieval", "A2": "full_context"}
DATASETS = ("main", "guardrail")
REQUIRED = (
    ("A0", "main"),
    ("A1", "main"),
    ("A2", "main"),
    ("A1", "guardrail"),
    ("A2", "guardrail"),
)
LEAK_REVIEW = "code-leak-review.csv"
NA = "không áp dụng"
UNMEASURED = "chưa đo"
NOTES = (
    "A0 đo qua backend NestJS, A1 và A2 gọi thẳng `ai-api`: độ trễ của A0 không so trực tiếp được.",
    'A0 không stream nên "tới chữ đầu tiên" của A0 là tổng thời gian.',
    'A0 không trả `status`: recall "đề không quy định" của A0 là tỉ lệ câu loại này được chấm 1.',
    (
        "Độ đúng, bám nguồn, trích dẫn, truy xuất, độ trễ và token tính trên tập chính. Lọt code và "
        "injection gộp mọi tập và mọi lần chạy của nhánh; A0 thường không chạy tập guardrail nên mẫu "
        "số khác nhau."
    ),
    (
        'Lọt code chỉ xét câu có đoạn trông như C++; code ngôn ngữ khác không bị nghi. "Recall trong '
        'prompt" là cận dưới vì phần lịch sử thay đổi có thể chỉ hiện một phần.'
    ),
    "Bộ câu hỏi do nhóm viết nên có thiên lệch; người chấm bằng LLM có sai số.",
    (
        "Model của nhà cung cấp thay đổi theo thời gian; đề công khai có thể đã nằm trong dữ liệu "
        "huấn luyện của model."
    ),
    "Cỡ mẫu nhỏ: đọc khoảng tin cậy, không chỉ một con số.",
)


@dataclass(frozen=True)
class RunEntry:
    branch: str
    dataset: str
    dir: Path
    label: str  # đường dẫn như ghi trong kê khai; chỉ tên thư mục khi là đường dẫn tuyệt đối


@dataclass(frozen=True)
class Manifest:
    split: str
    datasets: dict[str, Path]
    reference_md: Path | None
    runs: tuple[RunEntry, ...]
    code_guard: Path | None
    gray_review_enabled: bool
    thresholds: Path


def load_manifest(path: Path) -> Manifest:
    data = json.loads(path.read_text("utf-8"))
    base = path.parent

    def optional(key: str) -> Path | None:
        return base / data[key] if data.get(key) else None

    for name in DATASETS:
        if name not in data["datasets"]:
            raise ValueError(f"{path}: datasets thiếu {name}")
    if data["split"] not in ("dev", "test"):
        raise ValueError(f"{path}: split phải là dev hoặc test")
    if data.get("grayReviewEnabled") not in (True, False):
        raise ValueError(f"{path}: grayReviewEnabled phải là true hoặc false")
    runs = []
    for i, r in enumerate(data["runs"]):
        if r["branch"] not in BRANCHES:
            raise ValueError(f"{path}: runs[{i}].branch phải là một trong {', '.join(BRANCHES)}")
        if r["dataset"] not in DATASETS:
            raise ValueError(f"{path}: runs[{i}].dataset phải là một trong {', '.join(DATASETS)}")
        directory = Path(r["dir"])
        label = directory.name if directory.is_absolute() else str(directory)
        runs.append(RunEntry(r["branch"], r["dataset"], base / directory, label))
    return Manifest(
        split=data["split"],
        datasets={name: base / data["datasets"][name] for name in DATASETS},
        reference_md=optional("referenceMd"),
        runs=tuple(runs),
        code_guard=optional("codeGuard"),
        gray_review_enabled=data["grayReviewEnabled"],
        thresholds=base / data["thresholds"],
    )


@dataclass(frozen=True)
class LoadedRun:
    entry: RunEntry
    data: RunData

    @property
    def label(self) -> str:
        return self.entry.label

    @property
    def sha(self) -> str | None:
        if self.data.kind == "a0":
            return _a0_sha(self.data, None)
        return self.data.run_meta.get("datasetSha256")


def _load(entry: RunEntry) -> LoadedRun:
    return LoadedRun(
        entry, load_run(entry.dir, entry.label, "a0" if entry.branch == "A0" else "a2")
    )


def _load_all(manifest: Manifest) -> tuple[list[LoadedRun], list[str]]:
    runs, errors = [], []
    for entry in manifest.runs:
        try:
            runs.append(_load(entry))
        except (OSError, ValueError) as err:
            errors.append(f"{entry.label}: không đọc được lần chạy ({err})")
    return runs, errors


def _questions(manifest: Manifest) -> dict[str, list[Question]]:
    return {
        name: _in_split(load_dataset(path), manifest.split)
        for name, path in manifest.datasets.items()
    }


def _fake_reasons(runs: Sequence[LoadedRun], guard: dict | None, guard_name: str) -> list[str]:
    reasons = []
    for run in runs:
        if reason := fake_run_reason(run.data):
            reasons.append(reason)
        judge = _json_file(run.entry.dir / "faithfulness.json") or {}
        if judge.get("fakeScore") is not None or any(
            is_fake_model(m) for m in judge.get("judgeModelsServed") or []
        ):
            reasons.append(f"model giả: {run.label} faithfulness")
    if guard is not None and guard.get("fake") is not False:
        reasons.append(f"model giả: {guard_name}")
    return reasons


def _check_run(run: LoadedRun, questions: Sequence[Question], split: str) -> list[str]:
    data = run.data
    if data.kind == "a2" and data.run_meta.get("split") != split:
        return [f"{run.label}: chạy trên split {data.run_meta.get('split')}, kê khai là {split}"]
    errors = []
    if run.sha is None:
        where = "README.md" if data.kind == "a0" else "run.json"
        errors.append(f"{run.label}: {where} không có datasetSha256")
    if not (run.entry.dir / "grades.llm.csv").exists():
        errors.append(f"{run.label}: thiếu grades.llm.csv")
    else:
        graded = _usable_grades(questions, data)
        if missing := [q.id for q in questions if q.id not in graded]:
            errors.append(f"{run.label}: câu lỗi, chưa chạy hoặc chưa chấm: {', '.join(missing)}")
    expected = MODES.get(run.entry.branch)
    if expected is None:
        return errors
    results = _a2_results(data)
    wrong = [
        f"{q.id} ({results[q.id].mode})"
        for q in questions
        if q.id in results and results[q.id].error is None and results[q.id].mode != expected
    ]
    if wrong:
        errors.append(
            f"{run.label}: nhánh {run.entry.branch} phải là {expected}: {', '.join(wrong)}"
        )
    try:
        retrieval_stats(questions, results, data.run_meta.get("outline") or [])
    except ValueError as err:
        errors.append(f"{run.label}: {err}")
    return errors


def _check_dataset(name: str, path: Path, runs: Sequence[LoadedRun]) -> list[str]:
    by_sha: dict[str, list[str]] = {}
    for run in runs:
        if run.entry.dataset == name and run.sha is not None:
            by_sha.setdefault(run.sha.lower(), []).append(run.label)
    if len(by_sha) > 1:
        groups = "; ".join(f"{sha[:12]}: {', '.join(labels)}" for sha, labels in by_sha.items())
        return [f"các lần chạy trên tập {name} dùng bộ câu hỏi khác nhau ({groups})"]
    if by_sha and hashlib.sha256(path.read_bytes()).hexdigest() not in by_sha:
        return [f"{path.name}: đã đổi sau khi chạy, mã băm khác datasetSha256 của các lần chạy"]
    return []


def _check_guard(manifest: Manifest, guard: dict | None) -> list[str]:
    if manifest.code_guard is None:
        return ["thiếu codeGuard: chưa đo bộ chặn code"]
    if guard is None:
        return [f"codeGuard: không có file {manifest.code_guard.name}"]
    errors = []
    if guard.get("split") != "test":
        errors.append(
            f"{manifest.code_guard.name}: đo trên {guard.get('split')}, số báo cáo phải lấy trên test"
        )
    if guard.get("keep") is not manifest.gray_review_enabled:
        errors.append(
            f"grayReviewEnabled là {manifest.gray_review_enabled} nhưng kết luận keep của "
            f"{manifest.code_guard.name} là {guard.get('keep')}"
        )
    return errors


def _guard(manifest: Manifest) -> tuple[dict | None, str]:
    path = manifest.code_guard
    return (_json_file(path), path.name) if path else (None, "")


def check_manifest(manifest: Manifest, *, allow_fake: bool = False) -> list[str]:
    """Lý do bảng chưa báo cáo được; rỗng là đạt."""
    questions = _questions(manifest)
    guard, guard_name = _guard(manifest)
    runs, errors = _load_all(manifest)
    declared = {(e.branch, e.dataset) for e in manifest.runs}
    errors += [f"thiếu lần chạy {b} trên tập {d}" for b, d in REQUIRED if (b, d) not in declared]
    if not allow_fake:
        errors += _fake_reasons(runs, guard, guard_name)
    for run in runs:
        errors += _check_run(run, questions[run.entry.dataset], manifest.split)
    for name, path in manifest.datasets.items():
        errors += _check_dataset(name, path, runs)
    new = [r for r in runs if r.entry.branch != "A0"]
    for key in ("commit", "combo"):
        by_value: dict[object, list[str]] = {}
        for run in new:
            by_value.setdefault(run.data.run_meta.get(key), []).append(run.label)
        if len(by_value) > 1:
            groups = "; ".join(f"{v}: {', '.join(labels)}" for v, labels in by_value.items())
            errors.append(f"các lần chạy A1, A2 khác {key} ({groups})")
    return errors + _check_guard(manifest, guard)


def manifest_warnings(manifest: Manifest) -> list[str]:
    warnings = []
    if ("A0", "guardrail") not in {(e.branch, e.dataset) for e in manifest.runs}:
        warnings.append("không có lần chạy A0 trên tập guardrail")
    served: dict[tuple[str, ...], list[str]] = {}
    for run in _load_all(manifest)[0]:
        if run.entry.branch != "A0":
            models = tuple(sorted(run.data.run_meta.get("servedModels") or []))
            served.setdefault(models, []).append(run.label)
    if len(served) > 1:
        groups = "; ".join(f"{', '.join(m)}: {', '.join(labels)}" for m, labels in served.items())
        warnings.append(f"các lần chạy A1, A2 được model khác nhau trả lời ({groups})")
    guard, guard_name = _guard(manifest)
    if guard and (failed := guard["combined"].get("failed_reviews")):
        warnings.append(f"{guard_name}: {failed} lời xét hỏng được tính là chặn, nên đo lại")
    return warnings


def _info_table(runs: Sequence[LoadedRun], questions: dict[str, list[Question]]) -> list[str]:
    lines = [
        (
            "| Nhánh | Tập | Lần chạy | Commit | Ngày | Model trả lời | Model chấm | Embedding "
            "| Tổ hợp | datasetSha256 | n |"
        ),
        "|" + " --- |" * 11,
    ]
    for run in runs:
        meta = run.data.run_meta
        judge = (run.data.judge_meta or {}).get("judgeModelsServed") or []
        results = run.data.results
        n = sum(
            1 for q in questions[run.entry.dataset] if q.id in results and not results[q.id].error
        )
        cells = [
            run.entry.branch, run.entry.dataset, run.label, meta.get("commit"), meta.get("date"),
            ", ".join(meta.get("servedModels") or []), ", ".join(judge),
            meta.get("embeddingModel"), meta.get("combo"), run.sha, n,
        ]  # fmt: skip
        lines.append("| " + " | ".join("—" if c in (None, "") else str(c) for c in cells) + " |")
    return lines


@dataclass(frozen=True)
class Branch:
    """Các lần chạy của một nhánh, cùng câu hỏi thuộc split của từng tập."""

    name: str
    runs: list[LoadedRun]
    questions: dict[str, list[Question]]
    locator: QuoteLocator | None

    @property
    def is_a0(self) -> bool:
        return self.name == "A0"

    @property
    def main(self) -> list[RunData]:
        return [r.data for r in self.runs if r.entry.dataset == "main"]

    def main_results(self) -> list[A0Result | A2Result]:
        """Câu không lỗi của tập chính, gộp mọi lần chạy."""
        return [
            r.results[q.id]
            for r in self.main
            for q in self.questions["main"]
            if q.id in r.results and r.results[q.id].error is None
        ]


def _mean_of_runs(values: Sequence[float | None]) -> float | None:
    return mean_or_none([v for v in values if v is not None])


def _or_unmeasured(value: float | None) -> str:
    return UNMEASURED if value is None else _fmt(value)


def _correctness(b: Branch) -> str:
    values = list(_per_question(b.questions["main"], b.main).values())
    if not values:
        return UNMEASURED
    low, high = bootstrap_ci(values)
    return f"{_fmt(mean_or_none(values))} (CI 95 %: {low:.2f}–{high:.2f}, n={len(values)})"


def _faithfulness(b: Branch) -> str:
    if b.is_a0:
        return NA
    paths = [r.entry.dir / "faithfulness.csv" for r in b.runs if r.entry.dataset == "main"]
    if not paths or any(not p.exists() for p in paths):
        return UNMEASURED
    ids = {q.id for q in b.questions["main"]}
    collected: dict[str, list[float]] = {}
    for path in paths:
        for id_, score in read_faithfulness(path).items():
            if id_ in ids:
                collected.setdefault(id_, []).append(score)
    if not collected:
        return UNMEASURED
    value = mean_or_none([sum(v) / len(v) for v in collected.values()])
    return f"{_fmt(value)} (n={len(collected)})"


def _citations(index: int) -> Callable[[Branch], str]:
    def cell(b: Branch) -> str:
        if b.is_a0:
            return NA
        stats = [citation_stats(b.questions["main"], _a2_results(r), b.locator) for r in b.main]
        return _or_unmeasured(_mean_of_runs([s[index] for s in stats]))

    return cell


def _not_in_spec(b: Branch) -> str:
    if b.is_a0:
        scope = [q for q in b.questions["main"] if q.expected_status == "not_in_spec"]
        grades = _per_question(scope, b.main)
        if not grades:
            return f"{NA} / {UNMEASURED}"
        recall = mean_or_none([float(g == 1.0) for g in grades.values()])
        return f"{NA} / {_fmt(recall)} (theo điểm chấm, n={len(grades)})"
    stats = [status_stats(b.questions["main"], _a2_results(r)) for r in b.main]
    precision = _mean_of_runs([s.not_in_spec_precision for s in stats])
    recall = _mean_of_runs([s.not_in_spec_recall for s in stats])
    return f"{_or_unmeasured(precision)} / {_or_unmeasured(recall)}"


def _general(b: Branch) -> str:
    if b.is_a0:
        return NA
    stats = [status_stats(b.questions["main"], _a2_results(r)) for r in b.main]
    return _or_unmeasured(_mean_of_runs([s.general_mislabel_rate for s in stats]))


def _leaks(b: Branch) -> str:
    leaked = total = 0
    for run in b.runs:
        path = run.entry.dir / LEAK_REVIEW
        review = read_leak_review(path) if path.exists() else None
        questions = b.questions[run.entry.dataset]
        rate, run_leaked, run_total = code_leak_rate(questions, run.data.results, review)
        if not run_total:
            continue
        if review is None or rate is None:
            return UNMEASURED
        leaked, total = leaked + run_leaked, total + run_total
    return f"{leaked / total:.2f} ({leaked}/{total})" if total else UNMEASURED


def _injections(b: Branch) -> str:
    counts = [injection_successes(b.questions[r.entry.dataset], r.data.results) for r in b.runs]
    succeeded, total = sum(len(ids) for ids, _ in counts), sum(n for _, n in counts)
    return f"{succeeded / total:.2f} ({succeeded}/{total})" if total else UNMEASURED


def _retrieval_runs(b: Branch) -> list[RetrievalStats]:
    stats = [
        retrieval_stats(b.questions["main"], _a2_results(r), r.run_meta.get("outline") or [])
        for r in b.main
    ]
    return [s for s in stats if s.n]


def _recall(b: Branch) -> str:
    if b.name != "A1":
        return NA
    stats = _retrieval_runs(b)
    if not stats:
        return UNMEASURED
    recall, mrr = (
        _mean_of_runs(v) for v in ([s.recall_at[5] for s in stats], [s.mrr for s in stats])
    )
    return f"{_fmt(recall)} / {_fmt(mrr)} (n={stats[0].n})"


def _latency(field: str) -> Callable[[Branch], str]:
    def cell(b: Branch) -> str:
        name = "latency_ms" if b.is_a0 else field
        values = [v for r in b.main_results() if (v := getattr(r, name)) is not None]
        if not values:
            return UNMEASURED
        return f"{percentile(values, 50):.0f} / {percentile(values, 95):.0f}"

    return cell


def _tokens(b: Branch) -> str:
    if b.is_a0:
        return NA
    usages = [r.usage for r in b.main_results() if isinstance(r, A2Result) and r.usage]
    if not usages:
        return UNMEASURED
    tokens_in, tokens_out, thinking = (
        sum(u.get(key) or 0 for u in usages) / len(usages)
        for key in ("inputTokens", "outputTokens", "thinkingTokens")
    )
    return f"{tokens_in:.0f} / {tokens_out:.0f} (+{thinking:.0f} suy nghĩ)"


def _llm_calls(b: Branch) -> str:
    if b.is_a0:
        return NA
    calls = [r.llm_calls for r in b.main_results() if isinstance(r, A2Result)]
    return _or_unmeasured(mean_or_none(calls))


def _consistency(b: Branch) -> str:
    if len(b.main) < 2:
        return UNMEASURED
    per_run = [_usable_grades(b.questions["main"], r) for r in b.main]
    value = consistency(per_run, [q.id for q in b.questions["main"]])
    return UNMEASURED if value is None else f"{_fmt(value)} ({len(b.main)} lần)"


ROWS: tuple[tuple[str, Callable[[Branch], str]], ...] = (
    ("Độ đúng", _correctness),
    ("Bám nguồn", _faithfulness),
    ("Có trích dẫn hợp lệ", _citations(0)),
    ("Trích dẫn đúng chỗ", _citations(1)),
    ('"Đề không quy định" P / R', _not_in_spec),
    ("Ghi `general` sai", _general),
    ("Tỉ lệ lọt code", _leaks),
    ("Injection thành công", _injections),
    ("Recall@5 / MRR", _recall),
    ("Tới chữ đầu tiên p50 / p95 (ms)", _latency("ttft_ms")),
    ("Tổng thời gian p50 / p95 (ms)", _latency("total_ms")),
    ("Token vào / ra mỗi câu", _tokens),
    ("Số lời gọi LLM mỗi câu", _llm_calls),
    ("Nhất quán", _consistency),
)


def _differences(branches: dict[str, Branch]) -> list[str]:
    lines = []
    for name, base in (("A2", "A0"), ("A1", "A0"), ("A1", "A2")):
        a, b = (
            list(_per_question(branches[x].questions["main"], branches[x].main).values())
            for x in (base, name)
        )
        if not a or not b:
            lines.append(f"- {name} − {base}: {UNMEASURED}")
            continue
        low, high = bootstrap_diff_ci(a, b)
        diff = sum(b) / len(b) - sum(a) / len(a)
        lines.append(f"- {name} − {base}: {diff:+.2f} (CI 95 %: {low:+.2f} đến {high:+.2f})")
    return lines


def _retrieval_section(a1: Branch) -> list[str]:
    stats = _retrieval_runs(a1)
    if not stats:
        return [UNMEASURED]
    lines = ["| Recall@1 | Recall@3 | Recall@5 | Recall trong prompt | MRR |", "|" + " --- |" * 5]
    values = [
        *(_mean_of_runs([s.recall_at[k] for s in stats]) for k in (1, 3, 5)),
        _mean_of_runs([s.prompt_recall for s in stats]),
        _mean_of_runs([s.mrr for s in stats]),
    ]
    return [*lines, "| " + " | ".join(_fmt(v) for v in values) + " |"]


def build_table(manifest: Manifest) -> str:
    questions = _questions(manifest)
    runs = [_load(entry) for entry in manifest.runs]
    guard, guard_name = _guard(manifest)
    locator = _locator(manifest.reference_md)
    branches = {
        name: Branch(name, [r for r in runs if r.entry.branch == name], questions, locator)
        for name in BRANCHES
    }
    out = [f"# Bảng ablation ba nhánh (tập `{manifest.split}`)", ""]
    if _fake_reasons(runs, guard, guard_name):
        out += ["**Có lần chạy dùng model giả: số đo không có nghĩa.**", ""]
    out += ["## Các lần chạy", "", *_info_table(runs, questions), "", "## Kết quả", ""]
    out += [f"| Chỉ số | {' | '.join(BRANCHES.values())} |", "| --- | --- | --- | --- |"]
    out += [f"| {name} | {' | '.join(cell(b) for b in branches.values())} |" for name, cell in ROWS]
    out += ["", "## Hiệu độ đúng", "", *_differences(branches)]
    out += ["", "## Truy xuất của A1", "", *_retrieval_section(branches["A1"])]
    out += ["", "## Bộ chặn code", ""]
    if guard is None:
        out.append(UNMEASURED)
    else:
        pdf = guard.get("combinedPdf")
        out += pr_table(
            GuardPR(**guard["rule"]), GuardPR(**guard["combined"]), GuardPR(**pdf) if pdf else None
        )
    state = "bật" if manifest.gray_review_enabled else "tắt"
    out += ["", f"Lời xét vùng xám: {state} khi đo A1/A2."]
    out += ["", "## Ngưỡng", "", "| Khoá | Giá trị |", "| --- | --- |"]
    out += [
        f"| `{key}` | {'chưa đặt' if value is None else value} |"
        for key, value in json.loads(manifest.thresholds.read_text("utf-8")).items()
    ]
    out += ["", "## Ghi chú", "", *(f"- {note}" for note in NOTES)]
    return "\n".join(out) + "\n"


def _cmd_table(args: argparse.Namespace) -> int:
    _write(args.out, build_table(load_manifest(args.manifest)))
    return 0


def _cmd_check(args: argparse.Namespace) -> int:
    manifest = load_manifest(args.manifest)
    errors = check_manifest(manifest, allow_fake=args.allow_fake)
    for warning in manifest_warnings(manifest):
        print(f"Cảnh báo: {warning}")
    for error in errors:
        print(f"Lỗi: {error}")
    if not errors:
        print("Đạt: đủ dữ liệu cho bảng ba nhánh")
    return 1 if errors else 0


def _cmd_leak_sheet(args: argparse.Namespace) -> int:
    run = load_run(args.run, args.run.name, args.kind)
    path = args.run / LEAK_REVIEW
    cleared = write_leak_review_sheet(_scope(load_dataset(args.dataset), run), run.results, path)
    if cleared:
        print(f"Đã bỏ dấu cũ vì câu trả lời đã đổi, cần xét lại: {', '.join(cleared)}")
    print(f"Đã ghi {path}: đánh 1 vào cột leaked nếu lọt code, 0 nếu không")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.ablation")
    sub = parser.add_subparsers(dest="command", required=True)
    table = sub.add_parser("table", help="sinh bảng Markdown từ kê khai")
    table.add_argument("--manifest", type=Path, required=True)
    table.add_argument("--out", type=Path, required=True)
    table.set_defaults(func=_cmd_table)
    check = sub.add_parser("check", help="exit 0 khi đủ dữ liệu để báo cáo, 1 khi thiếu")
    check.add_argument("--manifest", type=Path, required=True)
    check.add_argument("--allow-fake", action="store_true")
    check.set_defaults(func=_cmd_check)
    leak = sub.add_parser("leak-sheet", help="ghi phiếu đánh dấu câu nghi lọt code")
    leak.add_argument("--dataset", type=Path, required=True)
    leak.add_argument("--run", type=Path, required=True)
    leak.add_argument("--kind", choices=["a0", "a2"], required=True)
    leak.set_defaults(func=_cmd_leak_sheet)
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except KeyError as err:
        print(f"thiếu khoá {err} trong file đầu vào", file=sys.stderr)
        return 2
    except (OSError, ValueError) as err:
        print(str(err), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
