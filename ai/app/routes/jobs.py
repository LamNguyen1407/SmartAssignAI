from fastapi import APIRouter, Depends, Request

from app.auth import ApiError, require_service_token
from app.schemas import JobQuery, JobQueryResult, JobView, job_view

router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.get("/jobs/{job_id}", response_model=JobView)
async def get_job(job_id: str, request: Request) -> JobView:
    job = await request.app.state.deps.queue.get(job_id)
    if job is None:
        raise ApiError(404, "job_not_found", "Không tìm thấy job")
    return job_view(job)


@router.post("/jobs/query", response_model=JobQueryResult)
async def query_jobs(body: JobQuery, request: Request) -> JobQueryResult:
    jobs = await request.app.state.deps.queue.query(body.ids)
    return JobQueryResult(jobs=[job_view(j) for j in jobs])
