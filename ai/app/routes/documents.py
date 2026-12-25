import logging
from dataclasses import asdict

from bson import ObjectId
from fastapi import APIRouter, Depends, Request, Response

from app.auth import ApiError, require_service_token
from app.logging import log_event
from app.schemas import ReembedRequest, ReembedResponse
from pipelines.kb.reembed import reembed_document
from pipelines.llm.errors import ProviderError

logger = logging.getLogger("ai.documents")
# NestJS chờ 75 giây (`AI_DRAFT_TIMEOUT_MS`): trả phần đã làm trước khi bên gọi bỏ cuộc
REEMBED_BUDGET_S = 60.0
router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.delete("/documents/{document_id}", status_code=204)
async def delete_document(document_id: str, request: Request) -> Response:
    if not ObjectId.is_valid(document_id):
        return Response(status_code=204)  # không tài liệu nào mang id này, không ghi dấu gỡ
    deps = request.app.state.deps
    # huỷ job trước để worker thoát, rồi mới xoá dữ liệu; cả hai đều idempotent
    await deps.queue.cancel_for_document(document_id)
    await deps.kb.delete_document(document_id)
    return Response(status_code=204)


@router.post("/documents/{document_id}/reembed", response_model=ReembedResponse)
async def reembed(document_id: str, body: ReembedRequest, request: Request) -> ReembedResponse:
    deps = request.app.state.deps
    try:
        result = await reembed_document(
            deps.kb,
            deps.embedder,
            document_id,
            dry_run=body.dry_run,
            limit=body.limit,
            batch_size=deps.settings.embed_batch_size,
            batch_interval_s=deps.settings.embed_batch_interval_s,
            budget_s=REEMBED_BUDGET_S,
        )
    except ProviderError as err:
        log_event(
            logger, "reembed_failed", documentId=document_id, code=err.code, status=err.status
        )
        raise ApiError(503, "provider_unavailable", "Dịch vụ embedding không khả dụng") from err
    if result is None:
        raise ApiError(404, "document_not_found", "Không tìm thấy tài liệu đã nạp")
    if not body.dry_run:
        log_event(logger, "document_reembedded", documentId=document_id, **asdict(result))
    return ReembedResponse(**asdict(result))
