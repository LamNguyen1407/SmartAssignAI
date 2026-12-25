"""Tiến trình `runner`: nhận job `assessment`, đọc GridFS, chạy S1–S4 trong sandbox.

Tự kiểm tra xong ở đây; bài đánh giá được chuyển tiếp cho `ai-worker` ở stage `review`.

`python -m runner` chạy vòng lặp; `python -m runner health` in JSON, thoát 0 hoặc 1.
"""

import argparse
import asyncio
import contextlib
import hashlib
import json
import logging
import os
import signal
import sys
import time
from dataclasses import dataclass, field, replace
from datetime import UTC

from pydantic import ValidationError
from pymongo import AsyncMongoClient

from app.logging import configure_logging, error_fields, log_event, request_id_var
from app.settings import SettingsError
from jobs.ingestion import FileSource, FileTooLarge, GridFsFileSource, StorageNotFound
from jobs.queue import RUNNER_STAGES, ClaimedJob, JobError, JobQueue
from runner.archive import (
    MAX_JOB_CASES,
    MAX_JOB_UNCOMPRESSED_BYTES,
    LayoutError,
    ZipRejected,
    load_starter,
    load_test_group,
    safe_unzip,
)
from runner.docker_sandbox import DockerSandbox
from runner.health import check_health
from runner.models import AssessmentRequest, AssessmentResultView
from runner.pipeline import CheckInput, GroupInput, LeaseLost, StagedFilesTooLarge
from runner.sandbox import Sandbox, SandboxUnavailable
from runner.settings import RunnerSettings, load_runner_settings, zip_limits
from runner.static_stage import run_assessment_checks

RUNNER_JOB_TYPES = ("assessment",)
ALIVE_INTERVAL_S = 60
# Ngắn hơn `stop_grace_period` (120 s) của compose để kịp tự thoát trước SIGKILL.
SHUTDOWN_S = 100
_PROGRESS_TIMEOUT_S = 30
logger = logging.getLogger("ai.runner")

MESSAGES = {
    "storage_not_found": "Không tìm thấy tệp đã tải lên",
    "sandbox_unavailable": "Môi trường chạy thử tạm thời không dùng được",
    "internal_error": "Lỗi nội bộ",
}


@dataclass
class SandboxState:
    """Nhớ lần `ping` trước để chỉ log khi đổi trạng thái."""

    available: bool = True
    # Sau một lỗi Docker: có thể còn container, volume chưa xoá được.
    needs_cleanup: bool = False


@dataclass
class Activity:
    """Lần cuối `runner` tiến thêm một bước, để không báo "còn sống" khi đang kẹt."""

    job_id: str | None = None
    at: float = field(default_factory=time.monotonic)

    def touch(self, job_id: str | None) -> None:
        self.job_id = job_id
        self.at = time.monotonic()


@dataclass(frozen=True)
class RunnerDeps:
    queue: JobQueue
    files: FileSource
    sandbox: Sandbox
    settings: RunnerSettings
    static_sandbox: Sandbox
    sandbox_state: SandboxState = field(default_factory=SandboxState)
    activity: Activity = field(default_factory=Activity)


class _Rejected(Exception):
    """Đầu vào của job hỏng: thử lại cũng vô ích."""

    def __init__(self, code: str, message: str | None = None, **fields: object) -> None:
        super().__init__(code)
        self.error = JobError(code, message or MESSAGES[code])
        self.fields = fields


async def run_once(deps: RunnerDeps) -> bool:
    deps.activity.touch(None)
    if not await _sandbox_ready(deps):
        return False
    claimed = await deps.queue.claim(
        types=RUNNER_JOB_TYPES, stages=dict.fromkeys(RUNNER_JOB_TYPES, RUNNER_STAGES)
    )
    if claimed is None:
        return False
    await process_job(claimed, deps)
    return True


async def _sandbox_ready(deps: RunnerDeps) -> bool:
    state = deps.sandbox_state
    try:
        await asyncio.to_thread(deps.sandbox.ping)
        if state.needs_cleanup:
            # lúc này `runner` không có job nào nên mọi thứ mang nhãn của nó đều là đồ sót
            removed = await asyncio.to_thread(deps.sandbox.cleanup_leftovers)
            state.needs_cleanup = False
            log_event(logger, "sandbox_leftovers_removed", count=removed)
    except SandboxUnavailable as exc:
        if state.available:
            logger.warning("sandbox_unavailable", extra={"fields": {"reason": str(exc)}})
        state.available = False
        state.needs_cleanup = True
        return False
    if not state.available:
        log_event(logger, "sandbox_available")
    state.available = True
    return True


async def process_job(claimed: ClaimedJob, deps: RunnerDeps) -> None:
    token = request_id_var.set(claimed.job.payload.get("requestId"))
    try:
        await _process(claimed, deps)
    finally:
        request_id_var.reset(token)


async def _process(claimed: ClaimedJob, deps: RunnerDeps) -> None:
    job = claimed.job
    ids = {"jobId": job.job_id}  # không id bài: log còn lại sau khi sinh viên xoá dữ liệu
    started = time.monotonic()
    deps.activity.touch(job.job_id)
    log_event(logger, "runner_job_started", **ids)
    try:
        result = await _check(claimed, deps)
        document = result.model_dump(by_alias=True, mode="json")
        if result.mode == "assessment":
            saved = await deps.queue.hand_off(claimed, stage="review", result=document)
        else:
            saved = await deps.queue.complete(claimed, document)
        if not saved:
            raise LeaseLost
    except LeaseLost:
        log_event(logger, "lease_lost", **ids)
        return
    except Exception as exc:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
        error, retryable = _classify(exc)
        if isinstance(exc, SandboxUnavailable):
            deps.sandbox_state.needs_cleanup = True
        fields = exc.fields if isinstance(exc, (_Rejected, StagedFilesTooLarge)) else {}
        if retryable:
            fields = error_fields(exc)
        logger.warning(
            "runner_job_failed",
            extra={"fields": {**ids, "code": error.code, **fields}},
        )
        await deps.queue.fail(claimed, error, retryable=retryable)
        return
    log_event(
        logger,
        "runner_job_finished",
        jobId=job.job_id,
        durationMs=round((time.monotonic() - started) * 1000),
        compileOk=result.summary.compile_ok,
        testsPassed=result.summary.tests_passed,
        testsTotal=result.summary.tests_total,
    )


def _classify(exc: Exception) -> tuple[JobError, bool]:
    if isinstance(exc, _Rejected):
        return exc.error, False
    if isinstance(exc, StagedFilesTooLarge):
        return JobError("invalid_starter", str(exc)), False
    if isinstance(exc, StorageNotFound):
        return JobError("storage_not_found", MESSAGES["storage_not_found"]), False
    code = "sandbox_unavailable" if isinstance(exc, SandboxUnavailable) else "internal_error"
    return JobError(code, MESSAGES[code]), True


async def _check(claimed: ClaimedJob, deps: RunnerDeps) -> AssessmentResultView:
    async def beat(stage: str) -> None:
        if not await deps.queue.heartbeat(claimed, stage):
            raise LeaseLost
        deps.activity.touch(claimed.job.job_id)

    await beat("rules")
    request = _parse_request(claimed.job.payload)
    submitted, oversized = await _read_submission(claimed.job.job_id, request, deps)
    starter = await _read_starter(request, deps)
    await beat("rules")
    groups: list[GroupInput] = []
    remaining_bytes, remaining_cases = MAX_JOB_UNCOMPRESSED_BYTES, MAX_JOB_CASES
    for snapshot in request.test_groups:
        hidden = snapshot.visibility == "hidden"
        if hidden and request.mode == "self_check":
            continue  # không tải cả zip
        try:
            files = await _read_zip(snapshot.storage_id, deps, remaining_bytes)
            group = load_test_group(files, snapshot.kind)
            remaining_bytes -= sum(len(data) for data in files.values())
            remaining_cases -= len(group.cases)
            if remaining_cases < 0:
                raise LayoutError(f"cộng mọi nhóm có quá {MAX_JOB_CASES} case")
        except (ZipRejected, LayoutError) as exc:
            # lý do có thể nêu tên case hay tên file, thứ không được lưu của nhóm ẩn
            reason = "file test không hợp lệ" if hidden else str(exc)
            raise _Rejected("invalid_test_group", f"{snapshot.name}: {reason}") from exc
        groups.append(GroupInput(snapshot=snapshot, files=group))
        await beat("rules")

    loop = asyncio.get_running_loop()

    def progress(stage: str) -> None:
        asyncio.run_coroutine_threadsafe(beat(stage), loop).result(timeout=_PROGRESS_TIMEOUT_S)

    inp = CheckInput(
        request=request,
        submitted=submitted,
        starter=starter,
        groups=groups,
        oversized=oversized,
    )
    return await run_assessment_checks(
        inp,
        deps.sandbox,
        deps.static_sandbox,
        deps.settings,
        progress,
        lambda: beat("static"),
    )


def _parse_request(payload: dict) -> AssessmentRequest:
    body = {key: value for key, value in payload.items() if key != "requestId"}
    try:
        return AssessmentRequest.model_validate(body)
    except ValidationError as exc:
        # chỉ loc và type: input, msg có thể chứa nội dung của bài
        problems = [
            ".".join(str(part) for part in err["loc"]) + f": {err['type']}" for err in exc.errors()
        ]
        raise _Rejected("internal_error", problems=problems) from exc


async def _read_submission(
    job_id: str, request: AssessmentRequest, deps: RunnerDeps
) -> tuple[dict[str, bytes], frozenset[str]]:
    submitted: dict[str, bytes] = {}
    oversized: set[str] = set()
    limit = deps.settings.sandbox.submit_file_max_bytes
    for file in request.files:
        try:
            data = await deps.files.read(file.storage_id, max_bytes=limit)
        except FileTooLarge:
            oversized.add(file.name)  # lỗi của bài nộp, S1 báo `file_too_large`
            continue
        if len(data) != file.size or hashlib.sha256(data).hexdigest() != file.sha256:
            logger.warning(
                "submission_file_mismatch",
                extra={
                    "fields": {"jobId": job_id, "file": file.name, "storageId": file.storage_id}
                },
            )
            raise _Rejected("storage_not_found")
        submitted[file.name] = data
    return submitted, frozenset(oversized)


async def _read_starter(request: AssessmentRequest, deps: RunnerDeps) -> dict[str, bytes]:
    if request.starter is None:
        return {}
    try:
        return load_starter(await _read_zip(request.starter.storage_id, deps))
    except (ZipRejected, LayoutError) as exc:
        raise _Rejected("invalid_starter", str(exc)) from exc


async def _read_zip(
    storage_id: str, deps: RunnerDeps, remaining_bytes: int | None = None
) -> dict[str, bytes]:
    """`remaining_bytes`: phần còn lại của trần cả lượt, chỉ tính cho nhóm test (C6)."""
    settings = deps.settings.sandbox
    try:
        data = await deps.files.read(storage_id, max_bytes=settings.zip_max_bytes)
    except FileTooLarge as exc:
        raise ZipRejected("too_large", f"zip lớn quá {settings.zip_max_bytes} byte") from exc
    limits = zip_limits(settings)
    if remaining_bytes is not None:
        limits = replace(limits, max_total_bytes=min(limits.max_total_bytes, remaining_bytes))
    return await asyncio.to_thread(safe_unzip, data, limits)


async def run_forever(deps: RunnerDeps, stop: asyncio.Event) -> None:
    alive = asyncio.create_task(_log_alive(deps))
    try:
        while not stop.is_set():
            try:
                if await run_once(deps):
                    continue
            except Exception as exc:  # noqa: BLE001 - chỉ ghi kiểu lỗi và vị trí
                # lỗi thoáng qua (Mongo step-down, mạng): lease hết hạn rồi claim nhận lại
                logger.error("runner_loop_error", extra={"fields": error_fields(exc)})
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=deps.settings.poll_s)
    finally:
        alive.cancel()


async def _log_alive(deps: RunnerDeps) -> None:
    """Task riêng để vẫn báo trong lúc một job dài đang chạy.

    Lease dài hơn mọi bước hợp lệ, nên quá lease mà không tiến thêm bước nào là đang kẹt.
    """
    while True:
        job_id = deps.activity.job_id
        idle_s = time.monotonic() - deps.activity.at
        if idle_s <= deps.settings.lease_s:
            log_event(logger, "runner_alive", jobId=job_id)
        else:
            fields = {"jobId": job_id, "idleS": round(idle_s, 1)}
            logger.warning("runner_stuck", extra={"fields": fields})
        await asyncio.sleep(ALIVE_INTERVAL_S)


async def _run(
    settings: RunnerSettings, sandbox: DockerSandbox, static_sandbox: DockerSandbox
) -> None:
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)
    client = AsyncMongoClient(settings.mongodb_uri, tz_aware=True, tzinfo=UTC)
    db = client[settings.mongodb_db]
    deps = RunnerDeps(
        # index do ai-api tạo; runner chỉ dùng
        queue=JobQueue(db, lease_s=settings.lease_s, max_attempts=settings.max_attempts),
        files=GridFsFileSource(db, settings.gridfs_bucket),
        sandbox=sandbox,
        settings=settings,
        static_sandbox=static_sandbox,
    )
    log_event(
        logger,
        "runner_started",
        runnerId=settings.runner_id,
        image=sandbox.image,
        staticImage=static_sandbox.image,
    )
    work = asyncio.create_task(run_forever(deps, stop))
    stopping = asyncio.create_task(stop.wait())
    await asyncio.wait({work, stopping}, return_when=asyncio.FIRST_COMPLETED)
    stopping.cancel()
    done, _ = await asyncio.wait({work}, timeout=SHUTDOWN_S)
    if not done:
        # Luồng đang chờ Docker không huỷ được và Python chờ nó lúc thoát, nên phải thoát thẳng.
        # Job được nhận lại khi hết lease; container sót được dọn ở lần khởi động sau.
        logger.warning(
            "runner_stop_forced",
            extra={"fields": {"jobId": deps.activity.job_id, "afterS": SHUTDOWN_S}},
        )
        logging.shutdown()
        os._exit(1)
    try:
        await work
    finally:
        await client.close()
        log_event(logger, "runner_stopped")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="runner")
    parser.add_argument("command", nargs="?", choices=("run", "health"), default="run")
    command = parser.parse_args(argv).command
    try:
        settings = load_runner_settings()
    except SettingsError as exc:
        print(exc, file=sys.stderr)
        return 1
    if command == "health":
        report = check_health(settings)
        print(json.dumps(report, ensure_ascii=False))
        return 0 if report["status"] == "ok" else 1

    configure_logging(settings.log_level)
    try:
        sandbox = DockerSandbox.from_env(image=settings.sandbox.image, runner_id=settings.runner_id)
        # cùng `runner_id`: dọn đồ sót của sandbox này là dọn cả hai
        static_sandbox = DockerSandbox.from_env(
            image=settings.static.image, runner_id=settings.runner_id
        )
        removed = sandbox.cleanup_leftovers()
    except SandboxUnavailable as exc:
        logger.error("runner_start_failed", extra={"fields": {"reason": str(exc)}})
        return 1
    if removed:
        log_event(logger, "sandbox_leftovers_removed", count=removed)
    try:
        asyncio.run(_run(settings, sandbox, static_sandbox))
    except Exception as exc:  # noqa: BLE001 - Python sẽ in cả thông báo của lỗi
        logger.error("runner_crashed", extra={"fields": error_fields(exc)})
        return 1
    return 0
