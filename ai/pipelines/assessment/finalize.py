"""Đầu vào của S5 và kết quả cuối của job đánh giá."""

import re
from collections.abc import Mapping, Sequence

from pipelines.assessment.aggregate import ScoredCriterion, aggregate_outcomes
from pipelines.assessment.review_types import ReviewedItem, ReviewOutcome, ReviewTarget
from pipelines.assessment.scoring import (
    CriterionScore,
    level_to_score,
    passed_of,
    score_deterministic,
)
from runner.models import (
    AssessmentRequest,
    AssessmentResultView,
    CodeRef,
    CriterionResult,
    CriterionSnapshot,
    MaxCyclomaticRule,
    OutcomeResultView,
    ReviewSummary,
    StaticConfig,
)

_MAX_COMPILE_ERRORS = 20
_MAX_CPPCHECK_FINDINGS = 20


def review_targets(
    req: AssessmentRequest, scores: Mapping[str, CriterionScore]
) -> tuple[ReviewTarget, ...]:
    """Tiêu chí `review`, và tiêu chí tất định không đạt để S5 giải thích."""
    return tuple(
        ReviewTarget(
            code=item.code,
            title=item.title,
            description=item.description,
            evidence=item.evidence,
            levels=tuple(item.levels),
            score=scores[item.code].score,
        )
        for item in req.criteria
        if item.evidence == "review" or passed_of(scores[item.code].score, item.threshold) is False
    )


def skip_reason(
    req: AssessmentRequest, *, llm_enabled: bool, has_step: bool, targets: Sequence[ReviewTarget]
) -> str | None:
    if not req.llm_review_allowed:
        return "not_allowed"
    if not llm_enabled or not has_step:
        return "disabled"
    return None if targets else "no_targets"


def build_evidence_lines(req: AssessmentRequest, result: AssessmentResultView) -> tuple[str, ...]:
    """Bằng chứng cho prompt (D19): không có gì của nhóm ẩn ngoài số đếm.

    Cũng không có chữ do sinh viên viết (tên hàm, tên biến, dòng code), vì các dòng này nằm ngoài
    vùng phân cách của bài nộp trong prompt.
    """
    lines = [
        f"{'Nhóm test ẩn' if group.visibility == 'hidden' else f'Nhóm {group.name}'}: "
        f"{group.passed}/{group.total} đạt"
        for group in result.tests.groups
    ]
    lines += [
        f"{item.code} tại {item.file}" + ("" if item.line is None else f":{item.line}")
        for item in result.rules.violations
    ]
    lines += [
        f"Lỗi biên dịch tại {position}"
        for position in _compile_error_positions(result.compile.log, req.submit_files)
    ]
    static = result.static if isinstance(result, OutcomeResultView) else None
    if static is None:
        return tuple(lines)
    lines += [
        f"{item.file}:{item.line} {item.id}"
        for item in static.cppcheck.findings[:_MAX_CPPCHECK_FINDINGS]
    ]
    limits = [
        rule.max
        for criterion in req.criteria
        if isinstance(criterion.config, StaticConfig)
        for rule in criterion.config.rules
        if isinstance(rule, MaxCyclomaticRule)
    ]
    lines += [
        f"{item.file}:{item.start_line} CCN {item.ccn}"
        for item in static.functions
        if limits and item.ccn > min(limits)
    ]
    return tuple(lines)


def _compile_error_positions(log: str, submit_files: Sequence[str]) -> list[str]:
    names = "|".join(re.escape(name) for name in submit_files)
    # chỉ dòng `error`: log của bài biên dịch được vẫn có cảnh báo cùng dạng vị trí
    pattern = rf"^({names}):([0-9]+):(?:[0-9]+:)? (?:fatal )?error:"
    found = re.finditer(pattern, log, re.MULTILINE)
    positions = dict.fromkeys(f"{match[1]}:{match[2]}" for match in found)
    return list(positions)[:_MAX_COMPILE_ERRORS]


def build_final_result(
    req: AssessmentRequest, result: OutcomeResultView, review: ReviewOutcome
) -> OutcomeResultView:
    items = {item.code: item for item in review.items} if review.status == "done" else {}
    criteria = [_criterion_result(item, result, items.get(item.code)) for item in req.criteria]
    scored = [
        ScoredCriterion(item.code, item.weight, tuple(item.outcome_codes), item.score)
        for item in criteria
    ]
    return result.model_copy(
        update={
            "criteria": criteria,
            "review": ReviewSummary(
                status=review.status,
                reason=review.reason,
                dropped_comments=review.dropped_comments,
                model=review.model,
                trace_id=review.trace_id,
            ),
            "outcomes": aggregate_outcomes(scored, req.outcomes, req.outcome_threshold),
            "outcome_defs": req.outcomes,
            "outcome_threshold": req.outcome_threshold,
            "suggestions": list(review.suggestions),
        }
    )


def _criterion_result(
    criterion: CriterionSnapshot, result: OutcomeResultView, item: ReviewedItem | None
) -> CriterionResult:
    scored = score_deterministic(criterion, result)
    score, ai_level = scored.score, None
    if criterion.evidence == "review" and item is not None and item.level is not None:
        score, ai_level = level_to_score(item.level), item.level
    citations = item.citations if item is not None else ()
    return CriterionResult(
        code=criterion.code,
        title=criterion.title,
        evidence=criterion.evidence,
        weight=criterion.weight,
        threshold=criterion.threshold,
        outcome_codes=criterion.outcome_codes,
        levels=criterion.levels,
        score=score,
        passed=passed_of(score, criterion.threshold),
        ai_level=ai_level,
        ai_comment=item.comment if item is not None else None,
        evidence_refs=[
            *scored.evidence_refs,
            *(CodeRef(file=file, line=line) for file, line in citations),
        ],
    )
