"""Đọc `results.jsonl` của lệnh chấm m6k thành dữ liệu cho các bảng của giai đoạn 2."""

import json
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from evaluation.assessment_config import LocalAssessmentConfig
from evaluation.assessment_runner import STATUS_FAILED, STATUS_OK
from evaluation.m4_bench import predicted_labels
from pipelines.assessment.aggregate import ScoredCriterion, aggregate_outcomes
from runner.models import CodeRef, CriterionResult, OutcomeResultView

_STALLED = "other:run_stalled"
# Case chưa chạy, sandbox treo, chương trình không khởi động được: không biết có quá giờ hay không.
_RUN_LOST = {_STALLED, "other:not_run", "other:run_error"}
_RULE_SCAN_LOST = {"missing_file", "file_too_large", "analysis_timeout"}
_STOPPED = {"time_limit", "memory_limit", "output_limit"}


@dataclass(frozen=True)
class ToolComment:
    criterion: str
    text: str
    refs: tuple[tuple[str, int], ...]


@dataclass(frozen=True)
class ToolOutcome:
    """`checked`: nhãn mà phép kiểm tìm ra nó đã chạy trọn, dù thấy hay không thấy lỗi."""

    label: str
    status: Literal["succeeded", "failed"]
    error: str | None
    detected: frozenset[str]
    checked: frozenset[str]
    levels: dict[str, int | None]
    scores: dict[str, float | None]
    comments: list[ToolComment]
    dropped_comments: int
    outcomes: dict[str, float | None]
    review_status: str | None
    model: str | None
    lines_sent: int | None
    lines_total: int | None
    file_sha256: dict[str, str]

    @property
    def partly_read(self) -> bool:
        if self.lines_sent is None or self.lines_total is None:
            return False
        return self.lines_sent < self.lines_total


def parse_result_line(line: Mapping) -> ToolOutcome:
    label, status = line["label"], line["status"]
    if status == STATUS_FAILED:
        return ToolOutcome(
            label=label,
            status="failed",
            error=line["error"],
            detected=frozenset(),
            checked=frozenset(),
            levels={},
            scores={},
            comments=[],
            dropped_comments=0,
            outcomes={},
            review_status=None,
            model=None,
            lines_sent=None,
            lines_total=None,
            file_sha256=line["fileSha256"],
        )
    if status != STATUS_OK:
        raise ValueError(f"{label}: status lạ {status!r}")
    view = OutcomeResultView.model_validate(line["result"])
    review = view.review
    detected = _detected(view)
    return ToolOutcome(
        label=label,
        status="succeeded",
        error=None,
        detected=detected,
        checked=_checked(view, detected),
        levels={item.code: item.ai_level for item in view.criteria if item.evidence == "review"},
        scores={item.code: item.score for item in view.criteria},
        comments=[_comment(item) for item in view.criteria if item.ai_comment],
        dropped_comments=review.dropped_comments if review else 0,
        outcomes={row.code: row.attainment for row in view.outcomes if row.level == "assignment"},
        review_status=review.status if review else None,
        model=review.model if review else None,
        lines_sent=review.lines_sent if review else None,
        lines_total=review.lines_total if review else None,
        file_sha256=line["fileSha256"],
    )


def _comment(item: CriterionResult) -> ToolComment:
    refs = tuple((ref.file, ref.line) for ref in item.evidence_refs if isinstance(ref, CodeRef))
    return ToolComment(criterion=item.code, text=item.ai_comment or "", refs=refs)


def _detected(view: OutcomeResultView) -> frozenset[str]:
    """Nhãn của M4; quá giờ ở nhóm ẩn mất mã thoát nên M4 không phân biệt được với chương trình treo."""
    hidden_timeouts = [
        case
        for group in view.tests.groups
        if group.visibility == "hidden"
        for case in group.cases
        if case.verdict == "time_limit" and case.exit_code is None
    ]
    if not hidden_timeouts:
        return frozenset(predicted_labels(view))
    # Bỏ đúng các case đó rồi hỏi lại M4: nhãn treo do case khác sinh ra vẫn còn.
    rest = view.model_copy(deep=True)
    for group in rest.tests.groups:
        if group.visibility == "hidden":
            group.cases = [
                case
                for case in group.cases
                if case.verdict != "time_limit" or case.exit_code is not None
            ]
    labels = predicted_labels(view) - {_STALLED}
    return frozenset(labels | (predicted_labels(rest) & {_STALLED}) | {"time_limit"})


def _checked(view: OutcomeResultView, detected: frozenset[str]) -> frozenset[str]:
    checked: set[str] = set()
    if _RULE_SCAN_LOST.isdisjoint(item.code for item in view.rules.violations):
        checked |= {"banned_include", "banned_pattern"}
    # hỏng mà trình biên dịch không chỉ ra lỗi nào trong bài là môi trường hỏng
    if view.compile.status == "ok" or "compile_error" in detected:
        checked.add("compile_error")
    groups = view.tests.groups
    all_ran = bool(groups) and all(group.status == "ran" for group in groups)
    if all_ran and _RUN_LOST.isdisjoint(detected):
        checked.add("time_limit")
        if _STOPPED.isdisjoint(case.verdict for group in groups for case in group.cases):
            checked.add("wrong_output")
    memory = view.tests.memory
    # lỗi bộ nhớ khác dừng chương trình trước bước tìm rò rỉ, mà `skipped_reason` vẫn là None
    if memory.skipped_reason is None and all(x.code == "memory_leak" for x in memory.findings):
        checked.add("memory_leak")
    return frozenset(checked)


def run_folders(set_dir: Path) -> list[Path]:
    """`run-1`, `run-2`, …, `run-10` theo thứ tự số."""
    return sorted(set_dir.glob("run-*"), key=lambda path: (len(path.name), path.name))


def load_runs(set_dir: Path) -> dict[str, list[ToolOutcome]]:
    """Kết quả của từng bài theo thứ tự các lượt."""
    folders = run_folders(set_dir)
    if not folders:
        raise FileNotFoundError(f"không có thư mục run-* trong {set_dir}")
    runs: dict[str, list[ToolOutcome]] = {}
    for folder in folders:
        for outcome in load_results(folder / "results.jsonl"):
            runs.setdefault(outcome.label, []).append(outcome)
    return runs


def load_results(path: Path) -> list[ToolOutcome]:
    outcomes: dict[str, ToolOutcome] = {}
    for number, line in enumerate(path.read_text("utf-8").split("\n"), start=1):
        if not line:
            continue
        try:
            outcome = parse_result_line(json.loads(line))
        except (KeyError, ValueError) as exc:
            raise ValueError(f"{path}: dòng {number}: {exc}") from exc
        if outcome.label in outcomes:
            raise ValueError(f"{path}: dòng {number}: nhãn {outcome.label} đã có ở trên")
        outcomes[outcome.label] = outcome
    return list(outcomes.values())


def citation_valid(ref: tuple[str, int], files: Mapping[str, str]) -> bool:
    name, line = ref
    if name not in files:
        return False
    source = files[name]
    # đếm như `pipelines/review/code_view.py`: chỉ `\n` mở dòng mới
    total = source.count("\n") + (source != "" and not source.endswith("\n"))
    return 1 <= line <= total


def outcome_attainment(
    scores: Mapping[str, float | None], config: LocalAssessmentConfig
) -> dict[str, float | None]:
    """Mức đạt từng chuẩn đầu ra của đề, tính bằng chính luật của M5."""
    criteria = [
        ScoredCriterion(item.code, item.weight, tuple(item.outcome_codes), scores.get(item.code))
        for item in config.criteria
    ]
    rows = aggregate_outcomes(criteria, config.outcomes, config.outcome_threshold)
    return {row.code: row.attainment for row in rows if row.level == "assignment"}
