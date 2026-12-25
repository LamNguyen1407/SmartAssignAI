import logging

from fastapi import APIRouter, Depends, Request, Response

from app.auth import ApiError, require_service_token
from app.logging import log_event, request_id_var
from app.schemas import AssessmentAccepted
from jobs.queue import JobErased
from runner.models import AssessmentContractError, AssessmentRequest, check_assessment_request

logger = logging.getLogger("ai.assessments")
router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.post("/assessments", status_code=202, response_model=AssessmentAccepted)
async def create_assessment(body: AssessmentRequest, request: Request) -> AssessmentAccepted:
    if body.mode == "self_check" and any(g.visibility == "hidden" for g in body.test_groups):
        raise ApiError(422, "hidden_tests_not_allowed", "Tự kiểm tra không được dùng nhóm test ẩn")
    try:
        check_assessment_request(body)
    except AssessmentContractError as err:
        raise ApiError(422, err.code, str(err)) from err
    # chỉ ghi field bên gọi đã gửi: job tự kiểm tra giữ đúng hình cũ, mặc định do model điền
    payload = body.model_dump(by_alias=True, mode="json", exclude_unset=True)
    payload["requestId"] = request_id_var.get()
    try:
        job, created = await request.app.state.deps.queue.enqueue_assessment(
            body.submission_id, payload
        )
    except JobErased as err:
        # 422 chứ không 404: NestJS coi 404 là sai cấu hình, giữ bài `queued` và gửi lại bài đã xoá
        raise ApiError(422, "job_not_found", "Job của bài này vừa bị xoá") from err
    log_event(
        logger,
        "assessment_enqueued",
        jobId=job.job_id,
        created=created,
    )
    return AssessmentAccepted(job_id=job.job_id)


@router.delete("/assessments/{submission_id}", status_code=204)
async def delete_assessment(submission_id: str, request: Request) -> Response:
    deleted = await request.app.state.deps.queue.delete_for_submission(submission_id)
    # không ghi id: log không được giữ id bài của người đã xoá dữ liệu
    log_event(logger, "assessment_erased", deleted=deleted)
    return Response(status_code=204)
