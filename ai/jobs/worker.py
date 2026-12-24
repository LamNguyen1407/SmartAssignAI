"""Tiến trình `ai-worker`: `python -m jobs.worker`."""

import asyncio
import logging
import signal

from app.deps import build_deps, close_deps
from app.logging import configure_logging, log_event
from app.settings import load_settings
from jobs.assessment_ai import AssessmentAiDeps, run_assessment_ai
from jobs.ingestion import IngestionDeps, run_ingestion
from jobs.queue import AI_WORKER_STAGES
from pipelines.review.run import LlmReviewStep

WORKER_JOB_TYPES = ("ingestion",)
ASSESSMENT_JOB_TYPE = "assessment"
logger = logging.getLogger("ai.worker")


async def run_once(deps: IngestionDeps, assessment: AssessmentAiDeps | None = None) -> bool:
    if assessment is None:
        claimed = await deps.queue.claim(types=WORKER_JOB_TYPES)
    else:
        claimed = await deps.queue.claim(
            types=(*WORKER_JOB_TYPES, ASSESSMENT_JOB_TYPE),
            stages={ASSESSMENT_JOB_TYPE: AI_WORKER_STAGES},
        )
    if claimed is None:
        return False
    if assessment is not None and claimed.job.type == ASSESSMENT_JOB_TYPE:
        await run_assessment_ai(claimed, assessment)
    else:
        await run_ingestion(claimed, deps)
    return True


async def run_forever(
    deps: IngestionDeps, stop: asyncio.Event, assessment: AssessmentAiDeps | None = None
) -> None:
    while not stop.is_set():
        try:
            if await run_once(deps, assessment):
                continue
        except Exception:
            # lỗi thoáng qua (Mongo step-down, mạng): lease của job hết hạn rồi claim nhận lại (B5)
            logger.exception("worker_loop_error", extra={"fields": {}})
        try:
            await asyncio.wait_for(stop.wait(), timeout=deps.settings.worker_poll_s)
        except TimeoutError:
            pass


async def _main() -> None:
    settings = load_settings()
    configure_logging(settings.log_level)
    # index do ai-api tạo (B19); worker chỉ dùng
    built = await build_deps(settings, create_indexes=False)
    deps = IngestionDeps(
        kb=built.kb,
        queue=built.queue,
        files=built.files,
        embedder=built.embedder,
        settings=settings,
        summarizer=built.llm.aux,
    )
    assessment = AssessmentAiDeps(
        queue=built.queue,
        files=built.files,
        settings=settings,
        review=LlmReviewStep(built.llm.review, built.tracer, settings),
    )
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)
    log_event(logger, "worker_started", types=[*WORKER_JOB_TYPES, ASSESSMENT_JOB_TYPE])
    try:
        await run_forever(deps, stop, assessment)
    finally:
        await close_deps(built)
        log_event(logger, "worker_stopped")


def main() -> None:
    asyncio.run(_main())


if __name__ == "__main__":
    main()
