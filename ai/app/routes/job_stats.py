from fastapi import APIRouter, Depends, Request

from app.auth import require_service_token
from app.schemas import JobStatsItem, JobStatsView

router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.get("/job-stats", response_model=JobStatsView)
async def get_job_stats(request: Request) -> JobStatsView:
    counts = await request.app.state.deps.queue.stats()
    return JobStatsView(
        counts=[
            JobStatsItem(
                type=item.type,
                status=item.status,
                count=item.count,
                oldest_created_at=item.oldest_created_at,
            )
            for item in counts
        ]
    )
