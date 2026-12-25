"""Hợp đồng của `POST /v1/reports/improvement-draft` (C6 của M6): chỉ số tổng hợp của cả lớp.

Số `null` nghĩa là "dưới 5 sinh viên": NestJS đã che trước khi gửi.
"""

from typing import Annotated

from pydantic import Field, StringConstraints

from app.schemas import ObjectIdStr, _Model, _Request
from pipelines.answer.schemas import AnswerPolicy, UsageView

_Code = Annotated[str, StringConstraints(max_length=20)]
_Title = Annotated[str, StringConstraints(max_length=200)]
_Count = Annotated[int, Field(ge=0)]
_Ratio = Annotated[float, Field(ge=0, le=1)]


class DraftCriterion(_Request):
    code: _Code
    title: _Title
    fail_rate: _Ratio | None
    mean_score: _Ratio | None


class DraftRow(_Request):
    section: Annotated[str, StringConstraints(pattern=r"^\d+(\.\d+)*$")]
    title: _Title | None
    question_count: _Count | None
    escalation_count: _Count | None
    wrong_feedback_rate: _Ratio | None
    criteria: Annotated[list[DraftCriterion], Field(max_length=50)]


class DraftUnmapped(_Request):
    question_count: _Count | None
    escalation_count: _Count | None


class DraftOutcome(_Request):
    code: _Code
    description: Annotated[str, StringConstraints(max_length=1000)]
    mean_attainment: _Ratio | None
    pass_rate: _Ratio | None


class ImprovementDraftRequest(_Request):
    request_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{8,128}$")]
    assignment_id: ObjectIdStr
    user_ref: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{16,64}$")]
    assignment_title: _Title
    spec_version: Annotated[int, Field(ge=1)]
    policy: AnswerPolicy
    rows: Annotated[list[DraftRow], Field(max_length=200)]
    unmapped: DraftUnmapped
    outcomes: Annotated[list[DraftOutcome], Field(max_length=50)]


class DraftChecks(_Model):
    code_blocks_replaced: int


class ImprovementDraftResponse(_Model):
    draft: str
    usage: UsageView
    trace_id: str | None
    prompt_version: str
    checks: DraftChecks
