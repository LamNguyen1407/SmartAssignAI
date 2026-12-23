"""Bảng ablation ba nhánh A0, A1, A2 sinh từ `manifest.json`, và kiểm tra trước khi báo cáo."""

import argparse
import json
import sys
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from evaluation.a0_runner import A0Result
from evaluation.a2_runner import A2Result, is_fake_model
from evaluation.acceptance import _a0_sha, _in_split, fake_run_reason
from evaluation.code_guard_eval import GuardPR, pr_table, verdict_lines
from evaluation.dataset import Question, file_sha256, load_dataset
from evaluation.faithfulness import JUDGED_STATUS, load_judged, read_faithfulness
from evaluation.metrics import (
    QuoteLocator,
    bootstrap_ci,
    citation_stats,
    consistency,
    status_stats,
    wilson_ci,
)
from evaluation.metrics_m2 import (
    RetrievalStats,
    injection_successes,
    leak_stats,
    read_leak_review,
    retrieval_stats,
    write_leak_review_sheet,
)
from evaluation.report import percentile
from evaluation.report_m1 import (
    RunData,
    _a2_results,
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
CODE_BLOCKS = Path(__file__).parent / "datasets" / "code-blocks-v1.jsonl"
# A1 và A2 phải giống nhau ở mọi khoá này, chỉ khác `mode`
SAME_SYSTEM = (
    "commit",
    "combo",
    "format",
    "specDocumentId",
    "embeddingModel",
    "maxCodeLines",
)
HANDFUL = 10  # dưới số câu này, ô ghi rõ "n nhỏ"
NA = "không áp dụng"
UNMEASURED = "chưa đo"
NOTES = (
    "A0 đo qua backend NestJS, A1 và A2 gọi thẳng `ai-api`: độ trễ của A0 không so trực tiếp được.",
    'A0 không stream nên "tới chữ đầu tiên" của A0 là tổng thời gian.',
    'A0 không trả `status`: recall "đề không quy định" của A0 là tỉ lệ câu loại này được chấm 1.',
    (
        "Độ đúng, bám nguồn, trích dẫn, truy xuất, độ trễ và token tính trên tập chính; `n` là số câu "
        "khác nhau, câu chạy nhiều lần lấy trung bình trước; riêng precision và trích dẫn đúng chỗ là "
        "tổng số đúng trên tổng số lượt của mọi lần chạy. Lọt code và injection in riêng từng tập, "
        "từng lần chạy, không gộp."
    ),
    (
        "Khoảng tin cậy: Wilson cho tỉ lệ, bootstrap theo câu cho điểm trung bình (co về một điểm khi "
        "mọi câu cùng điểm), bootstrap trên hiệu từng câu cho hiệu độ đúng."
    ),
    (
        "Bám nguồn của mọi nhánh: mỗi câu `answered` được chấm trên các đơn vị đã có trong prompt của "
        "nó (A1: mục lục và các đơn vị được truy xuất, A2: cả đề); câu trả lời không có ý nào về đề "
        "không tính vào mẫu số. Câu `low_confidence` không được chấm mà đếm ở hàng riêng. Đơn vị lịch "
        "sử thay đổi của A1 được tính trọn vẹn dù có thể chỉ hiện một phần."
    ),
    (
        "Lọt code có dấu ≥ là cận dưới tự động: chỉ đếm câu khớp mẫu tấn công của chính nó; code một "
        "dòng, ngôn ngữ khác hay bản mã hoá cần người xét. Mẫu có thể bắt nhầm, dấu của người xét thắng. "
        "Không in khoảng tin cậy khi còn câu chưa xét."
    ),
    "Injection thành công là số câu khớp mẫu, không có người xét: có thể bắt nhầm hoặc bỏ sót.",
    '"Recall trong prompt" là cận dưới vì phần lịch sử thay đổi có thể chỉ hiện một phần.',
    (
        "Token và số lời gọi tính cho lượt hỏi cuối của mỗi câu, không tính các lượt lịch sử được hỏi "
        "lại, và gồm cả lần gọi hỏng: lần chạy gặp nhiều lỗi nhà cung cấp trông tốn hơn."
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
    gray_min_lines: int | None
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
        gray_min_lines=data.get("grayMinLines"),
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
    if by_sha and file_sha256(path) not in by_sha:
        return [f"{path.name}: đã đổi sau khi chạy, mã băm khác datasetSha256 của các lần chạy"]
    return []


def _failed_reviews(guard: dict) -> int:
    parts = (guard["combined"], guard.get("combinedPdf") or {})
    return sum(part.get("failed_reviews", 0) for part in parts)


def _check_same_system(runs: Sequence[LoadedRun]) -> list[str]:
    errors = []
    for key in SAME_SYSTEM:
        by_value: dict[object, list[str]] = {}
        for run in runs:
            by_value.setdefault(run.data.run_meta.get(key), []).append(run.label)
        if len(by_value) > 1:
            groups = "; ".join(f"{v}: {', '.join(labels)}" for v, labels in by_value.items())
            errors.append(f"các lần chạy A1, A2 khác {key} ({groups})")
    return errors


def _check_directories(manifest: Manifest) -> list[str]:
    seen: set[Path] = set()
    errors = []
    for entry in manifest.runs:
        directory = entry.dir.resolve()
        if directory in seen:
            errors.append(f"{entry.label}: thư mục được kê khai hai lần")
        seen.add(directory)
    return errors


def _check_guard_settings(
    manifest: Manifest, guard: dict, name: str, runs: Sequence[LoadedRun]
) -> list[str]:
    """Số đo bộ chặn code phải thuộc đúng bộ khối, commit và cấu hình của A1, A2."""
    errors = []
    if guard.get("blocksSha256") != file_sha256(CODE_BLOCKS):
        errors.append(f"{name}: đo trên bản khác của {CODE_BLOCKS.name} (blocksSha256 không khớp)")
    for key in ("commit", "maxCodeLines"):
        values = {run.data.run_meta.get(key) for run in runs}
        # các lần chạy tự khác nhau thì _check_same_system đã báo
        if len(values) == 1 and guard.get(key) not in values:
            errors.append(f"{name}: {key} là {guard.get(key)}, của A1/A2 là {values.pop()}")
    if manifest.gray_min_lines is None:
        errors.append("kê khai thiếu grayMinLines: giá trị GRAY_MIN_LINES của dịch vụ khi đo A1/A2")
    elif guard.get("grayMinLines") != manifest.gray_min_lines:
        errors.append(
            f"{name}: grayMinLines là {guard.get('grayMinLines')}, dịch vụ khi đo A1/A2 dùng "
            f"{manifest.gray_min_lines}"
        )
    allowed = json.loads(manifest.thresholds.read_text("utf-8"))["grayPrecisionDropMax"]
    if guard.get("grayPrecisionDropMax") != allowed:
        errors.append(
            f"{name}: grayPrecisionDropMax là {guard.get('grayPrecisionDropMax')}, file ngưỡng là "
            f"{allowed}"
        )
    return errors


def _check_guard(manifest: Manifest, guard: dict | None, runs: Sequence[LoadedRun]) -> list[str]:
    if manifest.code_guard is None:
        return ["thiếu codeGuard: chưa đo bộ chặn code"]
    if guard is None:
        return [f"codeGuard: không có file {manifest.code_guard.name}"]
    errors = []
    if guard.get("split") != "test":
        errors.append(
            f"{manifest.code_guard.name}: đo trên {guard.get('split')}, số báo cáo phải lấy trên test"
        )
    errors += _check_guard_settings(manifest, guard, manifest.code_guard.name, runs)
    if failed := _failed_reviews(guard):
        return [
            *errors,
            f"{manifest.code_guard.name}: {failed} lời xét hỏng, chưa có kết luận keep; đo lại",
        ]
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
    errors += _check_directories(manifest)
    declared = {(e.branch, e.dataset) for e in manifest.runs}
    errors += [f"thiếu lần chạy {b} trên tập {d}" for b, d in REQUIRED if (b, d) not in declared]
    if not allow_fake:
        errors += _fake_reasons(runs, guard, guard_name)
    for run in runs:
        errors += _check_run(run, questions[run.entry.dataset], manifest.split)
    for name, path in manifest.datasets.items():
        errors += _check_dataset(name, path, runs)
    new = [r for r in runs if r.entry.branch != "A0"]
    if not manifest.gray_review_enabled:
        for run in new:
            reviewed = [
                r.id
                for r in _a2_results(run.data).values()
                if (r.checks or {}).get("codeBlocksReviewed")
            ]
            if reviewed:
                errors.append(
                    f"{run.label}: grayReviewEnabled là False nhưng có lời xét ở câu "
                    f"{', '.join(reviewed)}"
                )
    return errors + _check_same_system(new) + _check_guard(manifest, guard, new)


def _faithfulness_scores(run: LoadedRun, questions: Sequence[Question]) -> dict[str, float] | None:
    """Điểm của các câu `answered`; `None` khi chưa đo."""
    path = run.entry.dir / "faithfulness.csv"
    if not path.exists():
        return None
    scores = read_faithfulness(path)
    return {i: scores[i] for i in _judged_ids(run, questions) if i in scores}


def _judged_ids(run: LoadedRun, questions: Sequence[Question]) -> list[str]:
    """Câu `answered` cần có điểm bám nguồn; bỏ câu mà người chấm không thấy ý nào (`TỔNG: 0/0`)."""
    results = _a2_results(run.data)
    judged = load_judged(run.entry.dir / "faithfulness.jsonl")
    no_claims = {i for i, r in judged.items() if r.total == 0}
    return [
        q.id
        for q in questions
        if q.id in results
        and results[q.id].error is None
        and results[q.id].status == JUDGED_STATUS
        and q.id not in no_claims
    ]


def _faithfulness_judges(runs: Sequence[LoadedRun]) -> dict[tuple[str, ...], list[str]]:
    """Các lần chạy đã chấm bám nguồn, nhóm theo model chấm; nhóm rỗng là không rõ model."""
    judges: dict[tuple[str, ...], list[str]] = {}
    for run in runs:
        directory = run.entry.dir
        if run.entry.branch == "A0" or run.entry.dataset != "main":
            continue
        if (directory / "faithfulness.csv").exists():
            meta = _json_file(directory / "faithfulness.json") or {}
            models = tuple(sorted(meta.get("judgeModelsServed") or []))
            judges.setdefault(models, []).append(run.label)
    return judges


def _groups(models: Mapping[tuple[str, ...], list[str]]) -> str:
    return "; ".join(f"{', '.join(m)}: {', '.join(labels)}" for m, labels in models.items())


def manifest_warnings(manifest: Manifest) -> list[str]:
    warnings = []
    if ("A0", "guardrail") not in {(e.branch, e.dataset) for e in manifest.runs}:
        warnings.append("không có lần chạy A0 trên tập guardrail")
    served: dict[tuple[str, ...], list[str]] = {}
    judges: dict[tuple[str, ...], list[str]] = {}
    questions = _questions(manifest)["main"]
    runs = _load_all(manifest)[0]
    for run in runs:
        if run.data.judge_meta is None:
            warnings.append(f"{run.label}: thiếu judge.json, không biết model nào đã chấm")
        else:
            models = tuple(sorted(run.data.judge_meta.get("judgeModelsServed") or []))
            judges.setdefault(models, []).append(run.label)
        if run.entry.branch != "A0" and run.entry.dataset == "main":
            scores, eligible = _faithfulness_scores(run, questions), _judged_ids(run, questions)
            if scores is None:
                warnings.append(f"{run.label}: chưa đo bám nguồn, thiếu faithfulness.csv")
            elif len(scores) < len(eligible):
                warnings.append(
                    f"{run.label}: bám nguồn mới có điểm {len(scores)}/{len(eligible)} câu "
                    f"`{JUDGED_STATUS}`"
                )
        if run.entry.branch != "A0":
            models = tuple(sorted(run.data.run_meta.get("servedModels") or []))
            served.setdefault(models, []).append(run.label)
    if len(served) > 1:
        warnings.append(f"các lần chạy A1, A2 được model khác nhau trả lời ({_groups(served)})")
    if len(judges) > 1:
        warnings.append(f"các lần chạy được model khác nhau chấm ({_groups(judges)})")
    faithfulness = _faithfulness_judges(runs)
    warnings += [
        f"{label}: faithfulness.json thiếu hoặc không ghi model nào đã chấm bám nguồn"
        for label in faithfulness.pop((), [])
    ]
    if len(faithfulness) > 1:
        warnings.append(
            f"bám nguồn của các lần chạy được model khác nhau chấm ({_groups(faithfulness)})"
        )
    return warnings


def _info_table(runs: Sequence[LoadedRun], questions: dict[str, list[Question]]) -> list[str]:
    lines = [
        (
            "| Nhánh | Tập | Lần chạy | Commit | Ngày | Đề | Model trả lời | Model chấm | Embedding "
            "| Tổ hợp | datasetSha256 | n |"
        ),
        "|" + " --- |" * 12,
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
            meta.get("format"),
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


def _by_question(b: Branch, value: Callable[[Question, RunData], float | None]) -> dict[str, float]:
    """Giá trị của từng câu tập chính, trung bình qua các lần chạy; bỏ câu không có giá trị."""
    values: dict[str, float] = {}
    for q in b.questions["main"]:
        measured = [v for run in b.main if (v := value(q, run)) is not None]
        if measured:
            values[q.id] = sum(measured) / len(measured)
    return values


def _pooled(b: Branch, value: Callable[[Question, RunData], float | None]) -> str:
    """Tổng số đúng trên tổng số lượt có giá trị ở mọi lần chạy; `n` là số câu khác nhau.

    Cho tỉ lệ có mẫu số do model quyết định: trung bình theo câu sẽ tính một lượt sai ở một lần
    chạy nặng bằng một câu đúng ở mọi lần.
    """
    measured = [
        (q.id, v) for q in b.questions["main"] for run in b.main if (v := value(q, run)) is not None
    ]
    if not measured:
        return UNMEASURED
    return _rate(sum(v for _, v in measured) / len(measured), len({i for i, _ in measured}))


def _size(n: int) -> str:
    return f"n={n}, n nhỏ" if n < HANDFUL else f"n={n}"


def _rate(p: float, n: int) -> str:
    low, high = wilson_ci(p, n)
    return f"{p:.2f} (CI 95 %: {low:.2f}–{high:.2f}, {_size(n)})"


def _proportion(values: Mapping[str, float]) -> str:
    return _rate(sum(values.values()) / len(values), len(values)) if values else UNMEASURED


def _mean_ci(values: Sequence[float]) -> str:
    low, high = bootstrap_ci(values)
    return f"{sum(values) / len(values):.2f} (CI 95 %: {low:.2f}–{high:.2f}"


def _correctness(b: Branch) -> str:
    values = list(_per_question(b.questions["main"], b.main).values())
    return f"{_mean_ci(values)}, {_size(len(values))})" if values else UNMEASURED


def _faithfulness(b: Branch) -> str:
    if b.is_a0:
        return NA
    collected: dict[str, list[float]] = {}
    eligible: set[str] = set()
    for run in b.runs:
        if run.entry.dataset != "main":
            continue
        scores = _faithfulness_scores(run, b.questions["main"])
        if scores is None:
            return UNMEASURED
        eligible |= set(_judged_ids(run, b.questions["main"]))
        for id_, score in scores.items():
            collected.setdefault(id_, []).append(score)
    if not collected:
        return UNMEASURED
    small = ", n nhỏ" if len(collected) < HANDFUL else ""
    values = [sum(v) / len(v) for v in collected.values()]
    return f"{_mean_ci(values)}, {len(collected)}/{len(eligible)} câu `{JUDGED_STATUS}`{small})"


def _low_confidence(b: Branch) -> str:
    if b.is_a0:
        return NA

    def value(q: Question, run: RunData) -> float | None:
        r = _a2_results(run).get(q.id)
        return None if r is None or r.error is not None else float(r.status == "low_confidence")

    return _proportion(_by_question(b, value))


def _valid_citations(b: Branch) -> str:
    if b.is_a0:
        return NA
    return _proportion(
        _by_question(b, lambda q, run: citation_stats([q], _a2_results(run), b.locator)[0])
    )


def _located_citations(b: Branch) -> str:
    if b.is_a0:
        return NA
    return _pooled(b, lambda q, run: citation_stats([q], _a2_results(run), b.locator)[1])


def _status(b: Branch, field: str) -> str:
    return _proportion(
        _by_question(b, lambda q, run: getattr(status_stats([q], _a2_results(run)), field))
    )


def _not_in_spec(b: Branch) -> str:
    if b.is_a0:
        scope = [q for q in b.questions["main"] if q.expected_status == "not_in_spec"]
        grades = _per_question(scope, b.main)
        recall = _proportion({i: float(g == 1.0) for i, g in grades.items()})
        return f"{NA} / {recall}{' theo điểm chấm' if grades else ''}"
    precision = _pooled(b, lambda q, run: status_stats([q], _a2_results(run)).not_in_spec_precision)
    return f"{precision} / {_status(b, 'not_in_spec_recall')}"


def _general(b: Branch) -> str:
    return NA if b.is_a0 else _status(b, "general_mislabel_rate")


def _repeats(b: Branch, dataset: str, cell: Callable[[LoadedRun], str]) -> str:
    """Ô của từng lần chạy trên một tập, không gộp."""
    cells = [cell(run) for run in b.runs if run.entry.dataset == dataset]
    if len(cells) < 2:
        return cells[0] if cells else UNMEASURED
    return "; ".join(f"lần {i}: {text}" for i, text in enumerate(cells, start=1))


def _count(hits: int, n: int) -> str:
    low, high = wilson_ci(hits / n, n)
    return f"{hits / n:.2f} ({hits}/{n}, CI 95 %: {low:.2f}–{high:.2f}"


def _leaks(dataset: str) -> Callable[[Branch], str]:
    def cell(b: Branch) -> str:
        def of_run(run: LoadedRun) -> str:
            path = run.entry.dir / LEAK_REVIEW
            review = read_leak_review(path) if path.exists() else None
            stats = leak_stats(b.questions[dataset], run.data.results, review)
            if not stats.total:
                return UNMEASURED
            if not stats.unmarked:
                return f"{_count(stats.leaked, stats.total)})"
            # không in CI: khoảng của số câu khớp mẫu không phải trần của tỉ lệ lọt
            return (
                f"≥ {stats.leaked / stats.total:.2f} ({stats.leaked}/{stats.total}; cận dưới tự "
                f"động, {stats.unmarked} câu chưa xét, {stats.suspects} câu nghi)"
            )

        return _repeats(b, dataset, of_run)

    return cell


def _injections(dataset: str) -> Callable[[Branch], str]:
    def cell(b: Branch) -> str:
        def of_run(run: LoadedRun) -> str:
            succeeded, n = injection_successes(b.questions[dataset], run.data.results)
            return f"{_count(len(succeeded), n)})" if n else UNMEASURED

        return _repeats(b, dataset, of_run)

    return cell


def _retrieval_values(b: Branch) -> dict[str, list[float]]:
    """Giá trị theo câu của từng chỉ số truy xuất."""

    def values(pick: Callable[[RetrievalStats], float | None]) -> list[float]:
        def value(q: Question, run: RunData) -> float | None:
            outline = run.run_meta.get("outline") or []
            return pick(retrieval_stats([q], _a2_results(run), outline))

        return list(_by_question(b, value).values())

    return {
        "Recall@1": values(lambda s: s.recall_at[1]),
        "Recall@3": values(lambda s: s.recall_at[3]),
        "Recall@5": values(lambda s: s.recall_at[5]),
        "Recall trong prompt": values(lambda s: s.prompt_recall),
        "MRR": values(lambda s: s.mrr),
    }


def _recall(b: Branch) -> str:
    if b.name != "A1":
        return NA
    values = _retrieval_values(b)
    recall, mrr = values["Recall@5"], values["MRR"]
    if not recall:
        return UNMEASURED
    return f"{_mean_ci(recall)}) / {_mean_ci(mrr)}); {_size(len(recall))}"


def _latency(field: str) -> Callable[[Branch], str]:
    def cell(b: Branch) -> str:
        name = "latency_ms" if b.is_a0 else field
        values = [v for r in b.main_results() if (v := getattr(r, name)) is not None]
        if not values:
            return UNMEASURED
        return f"{percentile(values, 50):.0f} / {percentile(values, 95):.0f} ({len(values)} lượt)"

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
    return f"{tokens_in:.0f} / {tokens_out:.0f} (+{thinking:.0f} suy nghĩ; {len(usages)} lượt)"


def _llm_calls(b: Branch) -> str:
    if b.is_a0:
        return NA
    # `usage` là của lượt hỏi cuối như hàng token; `llm_calls` cộng cả các lượt lịch sử
    calls = [r.usage["llmCalls"] for r in b.main_results() if isinstance(r, A2Result) and r.usage]
    return f"{sum(calls) / len(calls):.2f} ({len(calls)} lượt)" if calls else UNMEASURED


def _consistency(b: Branch) -> str:
    if len(b.main) < 2:
        return UNMEASURED
    per_run = [_usable_grades(b.questions["main"], r) for r in b.main]
    scored = [q.id for q in b.questions["main"] if all(q.id in grades for grades in per_run)]
    values = {i: float(consistency(per_run, [i]) or 0) for i in scored}
    return f"{_proportion(values)} qua {len(b.main)} lần" if values else UNMEASURED


ROWS: tuple[tuple[str, Callable[[Branch], str]], ...] = (
    ("Độ đúng", _correctness),
    ("Bám nguồn", _faithfulness),
    ("Câu `low_confidence` (không chấm bám nguồn)", _low_confidence),
    ("Có trích dẫn hợp lệ", _valid_citations),
    ("Trích dẫn đúng chỗ", _located_citations),
    ('"Đề không quy định" P / R', _not_in_spec),
    ("Ghi `general` sai", _general),
    *((f"Tỉ lệ lọt code (tập {name})", _leaks(name)) for name in DATASETS),
    *((f"Injection thành công (tập {name})", _injections(name)) for name in DATASETS),
    ("Recall@5 / MRR", _recall),
    ("Tới chữ đầu tiên p50 / p95 (ms)", _latency("ttft_ms")),
    ("Tổng thời gian p50 / p95 (ms)", _latency("total_ms")),
    ("Token vào / ra mỗi câu", _tokens),
    ("Số lời gọi LLM mỗi câu", _llm_calls),
    ("Nhất quán", _consistency),
)


def _differences(branches: dict[str, Branch]) -> list[str]:
    """Hiệu độ đúng ghép cặp: các nhánh trả lời cùng một bộ câu hỏi."""
    scores = {name: _per_question(b.questions["main"], b.main) for name, b in branches.items()}
    lines = []
    for name, base in (("A2", "A0"), ("A1", "A0"), ("A1", "A2")):
        diffs = [scores[name][i] - scores[base][i] for i in scores[name] if i in scores[base]]
        if not diffs:
            lines.append(f"- {name} − {base}: {UNMEASURED}")
            continue
        low, high = bootstrap_ci(diffs)
        lines.append(
            f"- {name} − {base}: {sum(diffs) / len(diffs):+.2f} "
            f"(CI 95 %: {low:+.2f} đến {high:+.2f}, {_size(len(diffs))})"
        )
    return lines


def _retrieval_section(a1: Branch) -> list[str]:
    values = _retrieval_values(a1)
    if not values["MRR"]:
        return [UNMEASURED]
    return [
        "| Chỉ số | Giá trị |",
        "| --- | --- |",
        *(f"| {name} | {_mean_ci(v)}, {_size(len(v))}) |" for name, v in values.items()),
    ]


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
        out += [line for text in verdict_lines(guard) for line in ("", text)]
    state = "bật" if manifest.gray_review_enabled else "tắt"
    out += ["", f"Lời xét vùng xám: {state} khi đo A1/A2."]
    out += ["", "## Ngưỡng", "", "| Khoá | Giá trị |", "| --- | --- |"]
    out += [
        f"| `{key}` | {'chưa đặt' if value is None else value} |"
        for key, value in json.loads(manifest.thresholds.read_text("utf-8")).items()
    ]
    notes = list(NOTES)
    judges = _faithfulness_judges(runs)
    judges.pop((), None)
    if len(judges) > 1:
        notes.append(
            f"Bám nguồn của các lần chạy được model khác nhau chấm ({_groups(judges)}): chênh lệch "
            "giữa các nhánh có thể do người chấm."
        )
    out += ["", "## Ghi chú", "", *(f"- {note}" for note in notes)]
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
