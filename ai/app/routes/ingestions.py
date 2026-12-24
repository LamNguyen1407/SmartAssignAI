from fastapi import APIRouter, Depends, Request

from app.auth import require_service_token
from app.schemas import IngestionAccepted, IngestionBody

router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.post("/ingestions", status_code=202, response_model=IngestionAccepted)
async def create_ingestion(body: IngestionBody, request: Request) -> IngestionAccepted:
    job, _ = await request.app.state.deps.queue.enqueue_ingestion(
        body.document_id, body.model_dump(by_alias=True, mode="json")
    )
    return IngestionAccepted(job_id=job.job_id)
