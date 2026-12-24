"""S6: mức đạt chuẩn đầu ra của đề và của môn (H5).

NestJS tính lại bằng `aggregateOutcomes` khi giảng viên sửa điểm; hai bản dùng chung vector
`contracts/v1/examples/aggregation-cases.json`.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from pipelines.assessment.scoring import level_to_score, passed_of
from runner.models import OutcomeRow, OutcomeSnapshot


@dataclass(frozen=True)
class ScoredCriterion:
    code: str
    weight: float
    outcome_codes: tuple[str, ...]
    score: float | None  # điểm hiệu lực


def effective_score(
    score: float | None, lecturer_score: float | None, lecturer_level: int | None
) -> float | None:
    if lecturer_level is not None:
        return level_to_score(lecturer_level)
    return score if lecturer_score is None else lecturer_score


def aggregate_outcomes(
    criteria: Sequence[ScoredCriterion], outcomes: Sequence[OutcomeSnapshot], threshold: float
) -> list[OutcomeRow]:
    attained = {
        outcome.code: _assignment_attainment(criteria, outcome.code) for outcome in outcomes
    }
    course_codes = dict.fromkeys(code for o in outcomes for code in o.course_outcome_codes)

    def row(level: Literal["assignment", "course"], code: str, value: float | None) -> OutcomeRow:
        return OutcomeRow(level=level, code=code, attainment=value, met=passed_of(value, threshold))

    rows = [row("assignment", code, value) for code, value in attained.items()]
    for course_code in course_codes:
        values = [attained[o.code] for o in outcomes if course_code in o.course_outcome_codes]
        rows.append(row("course", course_code, _mean([v for v in values if v is not None])))
    return rows


def _assignment_attainment(criteria: Sequence[ScoredCriterion], code: str) -> float | None:
    linked = [(c.weight, c.score) for c in criteria if code in c.outcome_codes]
    scored = [(weight, score) for weight, score in linked if score is not None]
    if not scored:
        return None
    return sum(weight * score for weight, score in scored) / sum(weight for weight, _ in scored)


def _mean(values: Sequence[float]) -> float | None:
    return sum(values) / len(values) if values else None
