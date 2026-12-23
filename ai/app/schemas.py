"""Model Pydantic của API (JSON camelCase). Request `extra="forbid"`, response chỉ thêm (K1)."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from pydantic.alias_generators import to_camel

from jobs.queue import Job
from runner.models import AssessmentResultView, OutcomeResultView

ObjectIdStr = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{24}$")]


class _Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class _Request(_Model):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class IngestionContext(_Request):
    course_name: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    assignment_title: Annotated[str, StringConstraints(min_length=1, max_length=200)]


class IngestionRequest(_Request):
    kind: Literal["spec"]
    document_id: ObjectIdStr
    assignment_id: ObjectIdStr
    course_id: ObjectIdStr
    storage_id: ObjectIdStr
    version: Annotated[int, Field(ge=1)]
    format: Literal["pdf", "docx", "md", "txt"]
    filename: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    language: Literal["vi", "en"] = "vi"
    context: IngestionContext


class IngestionAccepted(_Model):
    job_id: str


class AssessmentAccepted(_Model):
    job_id: str


class JobErrorView(_Model):
    code: str
    message: str


class OutlineItem(_Model):
    ref: str
    page: int | None
    section_path: list[str]
    section_no: str | None


class WarningView(_Model):
    code: str
    count: int | None = None


class OutcomeSuggestionView(_Model):
    code: str
    description: str


class SuggestionsView(_Model):
    protected_identifiers: list[str]
    outcomes: list[OutcomeSuggestionView] = []


class IngestionResultView(_Model):
    ingest_run_id: str
    unit_count: int
    chunk_count: int
    spec_tokens: int
    token_estimate: str
    outline: list[OutlineItem]
    warnings: list[WarningView]
    suggestions: SuggestionsView
    embedding_model: str


class JobView(_Model):
    job_id: str
    type: str
    status: str
    stage: str
    attempts: int
    document_id: str | None
    submission_id: str | None = None
    error: JobErrorView | None
    result: IngestionResultView | OutcomeResultView | AssessmentResultView | None
    created_at: datetime
    updated_at: datetime


class JobQuery(_Request):
    ids: Annotated[list[str], Field(min_length=1, max_length=100)]


class JobQueryResult(_Model):
    jobs: list[JobView]


class JobStatsItem(_Model):
    type: str
    status: str
    count: int
    oldest_created_at: datetime


class JobStatsView(_Model):
    counts: list[JobStatsItem]


def _result_view(
    job: Job,
) -> IngestionResultView | OutcomeResultView | AssessmentResultView | None:
    if not job.result:
        return None
    if job.type != "assessment":
        return IngestionResultView.model_validate(job.result)
    # job đang chờ bước sau giữ kết quả trung gian, chưa phải kết quả của bài
    if job.status != "succeeded":
        return None
    if job.result["mode"] == "assessment":
        return OutcomeResultView.model_validate(job.result)
    return AssessmentResultView.model_validate(job.result)


def job_view(job: Job) -> JobView:
    return JobView(
        job_id=job.job_id,
        type=job.type,
        status=job.status,
        stage=job.stage,
        attempts=job.attempts,
        document_id=job.document_id,
        submission_id=job.submission_id,
        error=JobErrorView(code=job.error.code, message=job.error.message) if job.error else None,
        result=_result_view(job),
        created_at=job.created_at,
        updated_at=job.updated_at,
    )
