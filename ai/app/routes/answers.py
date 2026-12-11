"""`POST /v1/answers/stream`: trả lời một câu hỏi theo đề, stream SSE (K5, K6)."""

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent

from app.auth import ApiError, require_service_token
from pipelines.answer.graph import AnswerDeps, run_answer
from pipelines.answer.schemas import AnswerRequest

router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


async def checked_request(body: AnswerRequest, request: Request) -> AnswerRequest:
    """Lỗi trước khi stream trả JSON 4xx (C10); thân lỗi không chép giá trị đầu vào."""
    if body.mode_override == "retrieval":
        raise ApiError(422, "mode_not_supported", "Chế độ retrieval chưa được hỗ trợ")
    if body.request_id != request.headers.get("x-request-id"):
        raise ApiError(422, "invalid_request", "requestId: khác X-Request-Id")
    return body


@router.post("/answers/stream", response_class=EventSourceResponse)
async def stream_answer(
    request: Request, body: Annotated[AnswerRequest, Depends(checked_request)]
) -> AsyncIterator[ServerSentEvent]:
    deps = request.app.state.deps
    answer_deps = AnswerDeps(kb=deps.kb, llm=deps.llm, tracer=deps.tracer, settings=deps.settings)
    async for name, payload in run_answer(body, answer_deps, deps.answer_graph):
        # raw_data + by_alias: `data=<BaseModel>` ra tên field snake_case (spike ai-llm F2)
        yield ServerSentEvent(event=name, raw_data=payload.model_dump_json(by_alias=True))
