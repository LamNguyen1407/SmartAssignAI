"""Model Pydantic của API (JSON camelCase). Request `extra="forbid"`, response chỉ thêm (K1)."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from pydantic.alias_generators import to_camel

from jobs.queue import Job
from pipelines.kb.reembed import MAX_REEMBED_CHUNKS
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
    previous_document_id: ObjectIdStr | None = None


class FaqContent(_Request):
    seq: Annotated[int, Field(ge=1, le=9999)]
    question: Annotated[str, StringConstraints(min_length=1, max_length=2000)]
    answer: Annotated[str, StringConstraints(min_length=1, max_length=8000)]


class FaqIngestionRequest(_Request):
    kind: Literal["faq"]
    document_id: ObjectIdStr
    assignment_id: ObjectIdStr
    course_id: ObjectIdStr
    version: Annotated[int, Field(ge=1)]
    faq: FaqContent
    context: IngestionContext


IngestionBody = Annotated[IngestionRequest | FaqIngestionRequest, Field(discriminator="kind")]


class IngestionAccepted(_Model):
    job_id: str


class ReembedRequest(_Request):
    dry_run: bool
    limit: Annotated[int, Field(ge=1, le=MAX_REEMBED_CHUNKS)] = MAX_REEMBED_CHUNKS


class ReembedResponse(_Model):
    chunks: int
    stale: int
    updated: int
    remaining: int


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


class DiffOpView(_Model):
    tag: Literal["equal", "replace", "delete", "insert"]
    old: str
    new: str


class VersionDiffSectionView(_Model):
    status: Literal["changed", "added", "removed"]
    old_key: str | None
    new_key: str | None
    old_title: str | None
    new_title: str | None
    ops: list[DiffOpView]
    truncated: bool | None = None  # job cũ không có: dùng cờ chung của `VersionDiffView`


class VersionDiffView(_Model):
    previous_document_id: str
    previous_version: int
    sections: list[VersionDiffSectionView]
    unchanged_count: int
    truncated: bool


class ChangeSummaryDraftView(_Model):
    text: str
    model: str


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
    version_diff: VersionDiffView | None = None
    change_summary_draft: ChangeSummaryDraftView | None = None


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


class FeedbackRequest(_Request):
    """Không có chỗ cho chữ của sinh viên: lý do đánh giá ở lại phía NestJS (K19)."""

    trace_id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
    rating: Literal["correct", "wrong"]


class FeedbackAccepted(_Model):
    scored: bool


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
