"""`POST /v1/feedback`: ghi đánh giá đúng/sai của người dùng lên trace của câu trả lời (K19)."""

import logging

from fastapi import APIRouter, Depends, Request

from app.auth import require_service_token
from app.logging import log_event
from app.schemas import FeedbackAccepted, FeedbackRequest

logger = logging.getLogger("ai.feedback")

router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])


@router.post("/feedback", status_code=202, response_model=FeedbackAccepted)
async def create_feedback(body: FeedbackRequest, request: Request) -> FeedbackAccepted:
    scored = request.app.state.deps.tracer.score_feedback(body.trace_id, body.rating == "correct")
    log_event(logger, "feedback_scored", scored=scored)
    return FeedbackAccepted(scored=scored)
