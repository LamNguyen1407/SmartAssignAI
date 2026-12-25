"""`POST /v1/reports/improvement-draft`: nháp gợi ý cải tiến đề, đồng bộ, không ghi Mongo (C6)."""

import logging
import time
from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.auth import ApiError, require_service_token
from app.logging import log_event
from pipelines.llm.types import DeadlineExceeded, LlmError
from pipelines.reports.draft_models import ImprovementDraftRequest, ImprovementDraftResponse
from pipelines.reports.improvement_draft import EmptyDraft, generate_improvement_draft

logger = logging.getLogger("ai.reports")

router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


async def checked_request(
    body: ImprovementDraftRequest, request: Request
) -> ImprovementDraftRequest:
    if body.request_id != request.headers.get("x-request-id"):
        raise ApiError(422, "invalid_request", "requestId: khác X-Request-Id")
    # `null` là "dưới 5 sinh viên", không phải 0
    if not body.rows and body.unmapped.question_count == body.unmapped.escalation_count == 0:
        raise ApiError(422, "empty_table", "Bảng số liệu không có mục hay câu hỏi nào")
    return body


@router.post("/reports/improvement-draft", response_model=ImprovementDraftResponse)
async def create_improvement_draft(
    request: Request, body: Annotated[ImprovementDraftRequest, Depends(checked_request)]
) -> ImprovementDraftResponse:
    deps = request.app.state.deps
    started = time.monotonic()

    def log_outcome(outcome: str, llm_calls: int, replaced: int, truncated: bool) -> None:
        log_event(
            logger,
            "improvement_draft",
            requestId=body.request_id,
            assignmentId=body.assignment_id,
            rows=len(body.rows),
            llmCalls=llm_calls,
            outcome=outcome,
            codeBlocksReplaced=replaced,
            truncated=truncated,
            durationMs=round((time.monotonic() - started) * 1000),
        )

    try:
        generated = await generate_improvement_draft(
            body, client=deps.llm.answer, tracer=deps.tracer, settings=deps.settings
        )
    except LlmError as error:
        api_error = (
            ApiError(504, "deadline_exceeded", "Hết thời gian viết nháp")
            if isinstance(error, DeadlineExceeded)
            else ApiError(503, "provider_unavailable", "Nhà cung cấp LLM không dùng được")
        )
        replaced = error.code_blocks_replaced if isinstance(error, EmptyDraft) else 0
        log_outcome(api_error.code, error.usage.llm_calls, replaced, error.usage.truncated)
        raise api_error from error
    response = generated.response
    log_outcome(
        "ok",
        response.usage.llm_calls,
        response.checks.code_blocks_replaced,
        generated.truncated,
    )
    return response
