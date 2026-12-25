"""Tiến trình `ai-worker`: `python -m jobs.worker`."""

import asyncio
import logging
import signal
import sys
from datetime import timedelta

from app.deps import build_deps, close_deps
from app.logging import configure_logging, error_fields, log_event
from app.settings import SettingsError, load_settings
from jobs.assessment_ai import AssessmentAiDeps, run_assessment_ai
from jobs.ingestion import IngestionDeps, run_ingestion
from jobs.queue import AI_WORKER_STAGES, JobQueue
from pipelines.kb.store import KbStore
from pipelines.review.run import LlmReviewStep

WORKER_JOB_TYPES = ("ingestion",)
ASSESSMENT_JOB_TYPE = "assessment"
ORPHAN_RUN_AGE = timedelta(days=7)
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
        except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
            # lỗi thoáng qua (Mongo step-down, mạng): lease của job hết hạn rồi claim nhận lại (B5)
            logger.error("worker_loop_error", extra={"fields": error_fields(err)})
        try:
            await asyncio.wait_for(stop.wait(), timeout=deps.settings.worker_poll_s)
        except TimeoutError:
            pass


async def _delete_orphan_runs(kb: KbStore, queue: JobQueue) -> None:
    """Dọn lượt nạp dở lúc khởi động; hỏng thì lần khởi động sau dọn, không chặn worker."""
    try:
        runs = await kb.delete_orphan_runs(await queue.active_document_ids(), ORPHAN_RUN_AGE)
    except Exception as err:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
        logger.error("orphan_run_cleanup_failed", extra={"fields": error_fields(err)})
        return
    if runs:
        log_event(logger, "orphan_runs_deleted", runs=runs)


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
        await _delete_orphan_runs(built.kb, built.queue)
        await run_forever(deps, stop, assessment)
    finally:
        await close_deps(built)
        log_event(logger, "worker_stopped")


def main() -> None:
    try:
        asyncio.run(_main())
    except SettingsError as err:
        print(err, file=sys.stderr)  # chỉ có tên biến
        sys.exit(1)
    except Exception as err:  # noqa: BLE001 - Python sẽ in cả thông báo của lỗi
        logger.error("worker_crashed", extra={"fields": error_fields(err)})
        sys.exit(1)


if __name__ == "__main__":
    main()
