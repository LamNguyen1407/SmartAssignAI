from fastapi import APIRouter, Depends, Request, Response

from app.auth import require_service_token

router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.delete("/documents/{document_id}", status_code=204)
async def delete_document(document_id: str, request: Request) -> Response:
    deps = request.app.state.deps
    # huỷ job trước để worker thoát, rồi mới xoá dữ liệu; cả hai đều idempotent
    await deps.queue.cancel_for_document(document_id)
    await deps.kb.delete_document(document_id)
    return Response(status_code=204)
