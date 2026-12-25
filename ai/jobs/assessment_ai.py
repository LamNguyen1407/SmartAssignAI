"""Nửa `ai-worker` của job đánh giá: LLM đọc code (S5), tổng hợp chuẩn đầu ra (S6)."""

import logging
import time
import traceback
from dataclasses import dataclass

from pydantic import ValidationError

from app.logging import log_event, request_id_var
from app.settings import Settings
from jobs.ingestion import FileSource, FileTooLarge, StorageNotFound
from jobs.queue import ClaimedJob, Job, JobError, JobQueue
from pipelines.assessment.finalize import (
    build_evidence_lines,
    build_final_result,
    review_targets,
    skip_reason,
)
from pipelines.assessment.review_types import (
    ReviewInput,
    ReviewOutcome,
    ReviewStep,
    ReviewTarget,
    skipped_review,
)
from pipelines.assessment.scoring import score_deterministic
from pipelines.llm.types import LlmUnavailable
from runner.models import AssessmentRequest, OutcomeResultView

logger = logging.getLogger("ai.assessment")

MESSAGES = {
    "provider_unavailable": "Dịch vụ LLM không khả dụng",
    "internal_error": "Lỗi nội bộ",
}


@dataclass(frozen=True)
class AssessmentAiDeps:
    queue: JobQueue
    files: FileSource
    settings: Settings
    review: ReviewStep | None = None


class _LeaseLost(Exception):
    """Worker khác đã nhận job; dừng, không ghi gì thêm."""


class _InvalidJob(Exception):
    """Bản ghi job không đúng hợp đồng; `problems` chỉ có vị trí và loại lỗi."""

    def __init__(self, problems: list[str]) -> None:
        super().__init__("invalid job")
        self.problems = problems


async def run_assessment_ai(claimed: ClaimedJob, deps: AssessmentAiDeps) -> None:
    token = request_id_var.set(claimed.job.payload.get("requestId"))
    try:
        await _run(claimed, deps)
    finally:
        request_id_var.reset(token)


async def _run(claimed: ClaimedJob, deps: AssessmentAiDeps) -> None:
    job = claimed.job
    ids = {"jobId": job.job_id}  # không id bài: log còn lại sau khi sinh viên xoá dữ liệu
    started = time.monotonic()
    try:
        req, result = _parse(job)
        log_event(logger, "assessment_ai_started", **ids, studentRef=req.student_ref)
        review = await _review(claimed, req, result, deps)
        await _beat(claimed, deps, "aggregate")
        final = build_final_result(req, result, review)
        if not await deps.queue.complete(claimed, final.model_dump(by_alias=True, mode="json")):
            raise _LeaseLost
    except _LeaseLost:
        log_event(logger, "lease_lost", **ids)
        return
    except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
        code, retryable = _classify(err)
        details: dict[str, object] = {}
        if isinstance(err, _InvalidJob):
            details = {"problems": err.problems}
        elif code == "internal_error":
            # không có thông báo của ngoại lệ: nó có thể chứa nội dung bài nộp
            details = {"error": type(err).__name__, "frames": _frames(err)}
        logger.warning(
            "assessment_ai_failed",
            extra={"fields": {**ids, "code": code, **details}},
        )
        # luôn trả về stage của `ai-worker`: `runner` không chạy lại S1–S4 (D37)
        await deps.queue.fail(
            claimed, JobError(code, MESSAGES[code]), retryable=retryable, requeue_stage="review"
        )
        return
    log_event(
        logger,
        "assessment_ai_finished",
        jobId=job.job_id,
        reviewStatus=review.status,
        criteria=len(final.criteria),
        durationMs=round((time.monotonic() - started) * 1000),
    )


def _frames(err: Exception) -> list[str]:
    return [f"{f.filename}:{f.lineno} {f.name}" for f in traceback.extract_tb(err.__traceback__)]


def _classify(err: Exception) -> tuple[str, bool]:
    if isinstance(err, LlmUnavailable):
        return "provider_unavailable", True
    return "internal_error", not isinstance(err, _InvalidJob)


def _parse(job: Job) -> tuple[AssessmentRequest, OutcomeResultView]:
    body = {key: value for key, value in job.payload.items() if key != "requestId"}
    try:
        return AssessmentRequest.model_validate(body), OutcomeResultView.model_validate(job.result)
    except ValidationError as exc:
        # chỉ loc và type: input, msg có thể chứa nội dung của bài nộp hay của test
        raise _InvalidJob(
            [".".join(str(p) for p in e["loc"]) + f": {e['type']}" for e in exc.errors()]
        ) from None


async def _beat(claimed: ClaimedJob, deps: AssessmentAiDeps, stage: str) -> None:
    if not await deps.queue.heartbeat(claimed, stage):
        raise _LeaseLost


async def _review(
    claimed: ClaimedJob, req: AssessmentRequest, result: OutcomeResultView, deps: AssessmentAiDeps
) -> ReviewOutcome:
    """S5. Lỗi thoát ra ngoài khi job còn lần thử; ở lần cuối thì S6 vẫn chạy."""
    scores = {item.code: score_deterministic(item, result) for item in req.criteria}
    targets = review_targets(req, scores)
    reason = skip_reason(
        req,
        llm_enabled=deps.settings.assessment_llm_enabled,
        has_step=deps.review is not None,
        targets=targets,
    )
    if reason is not None or deps.review is None:
        return skipped_review(reason or "disabled")

    await _beat(claimed, deps, "review")
    max_attempts = deps.settings.ingest_max_attempts
    if claimed.job.attempts > max_attempts:
        # tiến trình chết ở lần thử cuối: `claim` trao thêm lần này chỉ để giữ kết quả S1–S4
        return _review_failed(claimed.job, "lease_expired")
    last_attempt = claimed.job.attempts == max_attempts
    if last_attempt and claimed.after_lost_lease:
        # chết thêm một lần nữa trong S5 thì job hết lượt và mất luôn kết quả S1–S4
        return ReviewOutcome(status="failed", reason="interrupted")
    try:
        files = await _read_files(claimed.job, req, deps)
        if not files:
            return skipped_review("no_room_for_code")  # mọi file đều quá cỡ
        return await deps.review.review(_review_input(claimed.job, req, result, targets, files))
    except LlmUnavailable:
        if not last_attempt:
            raise
        logger.warning(
            "assessment_review_unavailable", extra={"fields": {"jobId": claimed.job.job_id}}
        )
        return ReviewOutcome(status="failed", reason="provider_unavailable")
    except StorageNotFound as err:
        # thử lại cũng vô ích, và kết quả S1–S4 vẫn đúng
        return _review_failed(claimed.job, type(err).__name__)
    except Exception as err:
        if not last_attempt:
            raise
        # chỉ kiểu ngoại lệ: thông báo và traceback có thể chứa nội dung bài nộp
        return _review_failed(claimed.job, type(err).__name__)


def _review_failed(job: Job, error: str) -> ReviewOutcome:
    logger.error(
        "assessment_review_failed", extra={"fields": {"jobId": job.job_id, "error": error}}
    )
    return ReviewOutcome(status="failed", reason="internal_error")


async def _read_files(job: Job, req: AssessmentRequest, deps: AssessmentAiDeps) -> dict[str, str]:
    """Chỉ file nộp (model đã buộc `files` thuộc `submitFiles`), không file khung hay zip test."""
    files: dict[str, str] = {}
    skipped = 0
    for file in req.files:
        try:
            data = await deps.files.read(
                file.storage_id, max_bytes=deps.settings.submit_file_max_bytes
            )
        except FileTooLarge:
            skipped += 1  # `runner` đã ghi vi phạm `file_too_large`
            continue
        files[file.name] = data.decode("utf-8", "replace")
    if skipped:
        # `linesTotal` không gồm các file này
        logger.warning(
            "assessment_review_file_skipped",
            extra={"fields": {"jobId": job.job_id, "count": skipped}},
        )
    return files


def _review_input(
    job: Job,
    req: AssessmentRequest,
    result: OutcomeResultView,
    targets: tuple[ReviewTarget, ...],
    files: dict[str, str],
) -> ReviewInput:
    return ReviewInput(
        request_id=job.payload["requestId"],
        student_ref=req.student_ref,
        files=files,
        redacted_lines=req.redacted_lines,
        policy=req.policy,
        targets=targets,
        evidence_lines=build_evidence_lines(req, result),
    )
