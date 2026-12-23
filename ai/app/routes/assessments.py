import logging

from fastapi import APIRouter, Depends, Request

from app.auth import ApiError, require_service_token
from app.logging import log_event, request_id_var
from app.schemas import AssessmentAccepted
from runner.models import AssessmentRequest

logger = logging.getLogger("ai.assessments")
router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.post("/assessments", status_code=202, response_model=AssessmentAccepted)
async def create_assessment(body: AssessmentRequest, request: Request) -> AssessmentAccepted:
    if body.mode == "self_check" and any(g.visibility == "hidden" for g in body.test_groups):
        raise ApiError(422, "hidden_tests_not_allowed", "Tự kiểm tra không được dùng nhóm test ẩn")
    payload = body.model_dump(by_alias=True, mode="json") | {"requestId": request_id_var.get()}
    job, created = await request.app.state.deps.queue.enqueue_assessment(
        body.submission_id, payload
    )
    log_event(
        logger,
        "assessment_enqueued",
        jobId=job.job_id,
        submissionId=body.submission_id,
        created=created,
    )
    return AssessmentAccepted(job_id=job.job_id)
