"""Hợp đồng của `POST /v1/answers/stream` (K5, K6): request và các sự kiện SSE (JSON camelCase)."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, RootModel, StringConstraints
from pydantic.alias_generators import to_camel

from app.schemas import ObjectIdStr
from pipelines.llm.types import Usage

ANSWER_STATUSES = (
    "answered",
    "general",
    "not_in_spec",
    "declined_code",
    "out_of_scope",
    "low_confidence",
)
MODEL_STATUSES = ANSWER_STATUSES[:5]

FINAL_BLOCK_MARKER = "[[NGUON]]"
EMPTY_ANSWER_VI = "Chưa tìm được câu trả lời trong đề cho câu hỏi này."


class _Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class _Request(_Model):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class HistoryTurn(_Request):
    id: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    role: Literal["user", "assistant"]
    content: Annotated[str, StringConstraints(min_length=1, max_length=20_000)]


class AnswerPolicy(_Request):
    protected_identifiers: Annotated[
        list[Annotated[str, StringConstraints(pattern=r"^[A-Za-z_]\w{0,63}$")]],
        Field(max_length=200),
    ]
    max_code_lines: Annotated[int, Field(ge=1, le=200)]


class AnswerRequest(_Request):
    request_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{8,128}$")]
    assignment_id: ObjectIdStr
    spec_document_id: ObjectIdStr
    question: Annotated[str, StringConstraints(min_length=1, max_length=2000)]
    history: Annotated[list[HistoryTurn], Field(max_length=40)]
    history_summary: Annotated[str, StringConstraints(max_length=20_000)] = ""
    user_ref: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{16,64}$")]
    policy: AnswerPolicy
    mode_override: Literal["full_context", "retrieval"] | None = None


class StepEvent(_Model):
    name: Literal[
        "load_scope", "rewrite_query", "retrieve", "generate", "review_code", "verify_citations"
    ]


class DeltaEvent(_Model):
    text: str


class Citation(_Model):
    document_id: str
    version: int
    ref: str
    page: int | None
    section: str
    section_no: str | None
    quote: str
    kind: Literal["spec", "faq"]


class UsageView(_Model):
    input_tokens: int
    output_tokens: int
    cached_tokens: int
    thinking_tokens: int
    llm_calls: int
    model: str
    provider: str


class AnswerChecks(_Model):
    citations_dropped: int
    code_blocks_replaced: int
    code_blocks_reviewed: int = 0
    faq_units: int = 0
    faq_units_omitted: int = 0


class RetrievalView(_Model):
    """Ngữ cảnh đã dùng ở chế độ `retrieval`, chỉ `ref` (K11)."""

    chunk_refs: list[str]
    unit_refs: list[str]
    identifier_refs: list[str]


class FinalEvent(_Model):
    status: Literal[
        "answered", "general", "not_in_spec", "declined_code", "out_of_scope", "low_confidence"
    ]
    answer: Annotated[str, StringConstraints(min_length=1)]
    citations: list[Citation]
    mode: Literal["full_context", "retrieval"]
    usage: UsageView
    trace_id: str | None
    suggested_title: str | None
    checks: AnswerChecks
    retrieval: RetrievalView | None = None


class MemoryEvent(_Model):
    history_summary: str
    summarized_until: str
    usage: UsageView


class ErrorEvent(_Model):
    code: Literal[
        "spec_not_found",
        "provider_unavailable",
        "deadline_exceeded",
        "internal_error",
        "retrieval_unavailable",
    ]
    message: str
    retryable: bool


AnswerEvent = tuple[str, BaseModel]


class StepFrame(_Model):
    event: Literal["step"]
    data: StepEvent


class DeltaFrame(_Model):
    event: Literal["delta"]
    data: DeltaEvent


class FinalFrame(_Model):
    event: Literal["final"]
    data: FinalEvent


class MemoryFrame(_Model):
    event: Literal["memory"]
    data: MemoryEvent


class ErrorFrame(_Model):
    event: Literal["error"]
    data: ErrorEvent


class AnswerEventFrame(
    RootModel[
        Annotated[
            StepFrame | DeltaFrame | FinalFrame | MemoryFrame | ErrorFrame,
            Field(discriminator="event"),
        ]
    ]
):
    """Một khung SSE của `/v1/answers/stream`: tên sự kiện và payload (K6)."""


def usage_view(usage: Usage) -> UsageView:
    return UsageView(
        input_tokens=usage.input_tokens,
        output_tokens=usage.output_tokens,
        cached_tokens=usage.cached_tokens,
        thinking_tokens=usage.thinking_tokens,
        llm_calls=usage.llm_calls,
        model=usage.model,
        provider=usage.provider,
    )
