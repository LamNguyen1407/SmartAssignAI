import asyncio
import copy
import hashlib
import itertools
import json
import logging
import os
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from bson import ObjectId
from zips import make_zip

import runner.worker
from app.logging import JsonFormatter, request_id_var
from jobs.ingestion import FileTooLarge, StorageNotFound
from jobs.queue import ClaimedJob, Job, JobQueue
from runner.models import AssessmentResultView
from runner.pipeline import StagedFilesTooLarge
from runner.sandbox import (
    FakeSandbox,
    SandboxResult,
    SandboxRun,
    SandboxUnavailable,
    fake_result,
)
from runner.settings import load_runner_settings
from runner.worker import RunnerDeps, run_forever, run_once

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
REQUEST = json.loads((EXAMPLES / "assessment-request.json").read_text("utf-8"))
SOURCE = b'#include "charging.h"\nint cost() { return 1; }\n'
STARTER_ID = REQUEST["starter"]["storageId"]
SOURCE_ID = REQUEST["files"][0]["storageId"]
GROUP_ID = REQUEST["testGroups"][0]["storageId"]
SECOND_GROUP_ID = "65f0c0ffee000000000f0002"
GROUP_NAME = REQUEST["testGroups"][0]["name"]
STARTER = make_zip({"initial/main.cpp": b"int main() {}", "initial/charging.h": b"int cost();"})
SETTINGS = load_runner_settings(
    {"MONGODB_URI": "mongodb://unused", "MONGODB_DB": "unused", "RUNNER_ID": "me"}
)


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 11, 8, 0, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


class MemoryFiles:
    def __init__(self, files: dict[str, bytes]) -> None:
        self.files = files
        self.served: list[str] = []

    async def read(self, storage_id: str, *, max_bytes: int) -> bytes:
        if storage_id not in self.files:
            raise StorageNotFound(storage_id)
        if len(self.files[storage_id]) > max_bytes:
            raise FileTooLarge(storage_id)
        self.served.append(storage_id)
        return self.files[storage_id]


def group_zip(cases: int = 2) -> bytes:
    return make_zip({f"cases/c{number:03}/expected": b"ok\n" for number in range(cases)})


def clean_cppcheck(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
    return fake_result(stderr=b'<results version="2"><errors></errors></results>')


def all_pass(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
    return fake_result() if run.argv[0] == "g++" else fake_result(stdout=b"ok\n")


class World:
    """Một `runner` với MongoDB thật, file trong bộ nhớ và sandbox giả."""

    def __init__(self, db: Any) -> None:
        self.db = db
        self.clock = Clock()
        self.queue = self.new_queue()
        self.files = {STARTER_ID: STARTER, SOURCE_ID: SOURCE, GROUP_ID: group_zip()}
        self.sandbox = FakeSandbox(all_pass)
        self.static_sandbox = FakeSandbox(clean_cppcheck, image="static:test")
        self.deps = self.build()

    def new_queue(self) -> JobQueue:
        return JobQueue(self.db, lease_s=120, max_attempts=3, clock=self.clock)

    def build(self, queue: JobQueue | None = None) -> RunnerDeps:
        return RunnerDeps(
            queue=queue or self.queue,
            files=MemoryFiles(self.files),
            sandbox=self.sandbox,
            static_sandbox=self.static_sandbox,
            settings=SETTINGS,
        )

    def use(self, handler: Callable[[SandboxRun, Mapping[str, bytes]], SandboxResult]) -> None:
        self.sandbox = FakeSandbox(handler)
        self.deps = self.build()

    async def enqueue(self, change: Callable[[dict], None] = lambda body: None) -> str:
        """Payload đúng hình `ai-api` ghi: thân request cộng `requestId`."""
        body = copy.deepcopy(REQUEST)
        source = self.files.get(SOURCE_ID, SOURCE)
        body["files"][0] |= {"sha256": hashlib.sha256(source).hexdigest(), "size": len(source)}
        change(body)
        payload = {**body, "requestId": "req-12345678"}
        job, _ = await self.queue.enqueue_assessment(body["submissionId"], payload)
        return job.job_id

    async def job(self, job_id: str) -> Job:
        job = await self.queue.get(job_id)
        assert job is not None
        return job


@pytest.fixture
def world(db) -> World:
    return World(db)


def two_groups(body: dict) -> None:
    second = {
        **body["testGroups"][0],
        "groupId": "65f0c0ffee000000000e0002",
        "name": "Nhóm hai",
        "storageId": SECOND_GROUP_ID,
    }
    body["testGroups"].append(second)


def events(caplog: pytest.LogCaptureFixture, name: str) -> list[dict]:
    return [r.fields for r in caplog.records if r.getMessage() == name]


async def assert_rejected(world: World, job_id: str, code: str, text: str = "") -> None:
    assert await run_once(world.deps) is True
    job = await world.job(job_id)
    assert job.status == "failed" and job.attempts == 1 and job.error is not None
    assert job.error.code == code and text in job.error.message
    assert world.sandbox.staged == []


async def test_processes_self_check(world: World, caplog: pytest.LogCaptureFixture) -> None:
    job_id = await world.enqueue()
    with caplog.at_level(logging.INFO):
        assert await run_once(world.deps) is True
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.stage == "done" and job.error is None
    result = AssessmentResultView.model_validate(job.result)
    assert result.summary.tests_passed == result.summary.tests_total == 2
    assert result.summary.rules_ok and result.summary.compile_ok
    staged = world.sandbox.staged[0]
    assert staged["b0/charging.cpp"] == SOURCE and staged["b0/main.cpp"] == b"int main() {}"
    assert not any(path.endswith("expected") for files in world.sandbox.staged for path in files)
    [started] = events(caplog, "runner_job_started")
    assert started == {"jobId": job_id}
    [finished] = events(caplog, "runner_job_finished")
    assert finished.pop("durationMs") >= 0
    assert finished == {"jobId": job_id, "compileOk": True, "testsPassed": 2, "testsTotal": 2}
    assert await run_once(world.deps) is False


async def test_job_without_starter_or_groups(world: World) -> None:
    job_id = await world.enqueue(lambda body: body.update(starter=None, testGroups=[]))
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    assert job.result["summary"]["testsTotal"] == 0


@pytest.mark.parametrize("missing", [SOURCE_ID, STARTER_ID, GROUP_ID])
async def test_missing_storage(world: World, missing: str) -> None:
    job_id = await world.enqueue()
    del world.files[missing]
    await assert_rejected(world, job_id, "storage_not_found")


@pytest.mark.parametrize(
    "data", [b"khong phai zip", make_zip({"cases/a/input": b"1"}), make_zip({"x": b""})]
)
async def test_bad_group_zip(world: World, data: bytes) -> None:
    world.files[GROUP_ID] = data
    await assert_rejected(world, await world.enqueue(), "invalid_test_group", f"{GROUP_NAME}: ")


async def test_bad_starter_zip(world: World) -> None:
    world.files[STARTER_ID] = b"khong phai zip"
    await assert_rejected(world, await world.enqueue(), "invalid_starter")


async def test_starter_too_large_for_every_build_is_rejected(world: World) -> None:
    # nén tốt: 20 MiB dàn hai lần cho mỗi bản dựng, hai bản dựng là 80 MiB
    data = {"initial/main.cpp": b"int main() {}", "initial/data.bin": bytes(20_000_000)}
    world.files[STARTER_ID] = make_zip(data)
    world.files[SECOND_GROUP_ID] = world.files[GROUP_ID]

    def second_command(body: dict) -> None:
        two_groups(body)
        body["testGroups"][1]["compileCommand"] = "g++ -O1 -o other main.cpp charging.cpp"

    await assert_rejected(world, await world.enqueue(second_command), "invalid_starter", "MiB")
    assert await run_once(world.deps) is False


async def test_oversized_submission_is_a_violation(world: World) -> None:
    world.files[SOURCE_ID] = b"/" * (SETTINGS.sandbox.submit_file_max_bytes + 1)
    job_id = await world.enqueue()
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    assert [v["code"] for v in job.result["rules"]["violations"]] == ["file_too_large"]
    assert job.result["tests"]["groups"][0]["skippedReason"] == "rules_blocked"
    assert world.sandbox.staged == []
    assert SOURCE_ID not in world.deps.files.served  # bị từ chối trước khi vào RAM


@pytest.mark.parametrize(
    ("storage_id", "code"), [(STARTER_ID, "invalid_starter"), (GROUP_ID, "invalid_test_group")]
)
async def test_oversized_zip(world: World, storage_id: str, code: str) -> None:
    world.files[storage_id] = b"x" * (SETTINGS.sandbox.zip_max_bytes + 1)
    await assert_rejected(world, await world.enqueue(), code)
    assert storage_id not in world.deps.files.served


async def test_job_wide_case_cap(world: World) -> None:
    world.files[GROUP_ID] = world.files[SECOND_GROUP_ID] = group_zip(101)
    await assert_rejected(world, await world.enqueue(two_groups), "invalid_test_group", "Nhóm hai")


async def test_job_wide_byte_cap(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("runner.worker.MAX_JOB_UNCOMPRESSED_BYTES", 10)
    world.files[SECOND_GROUP_ID] = group_zip(2)  # 6 byte mỗi nhóm
    await assert_rejected(world, await world.enqueue(two_groups), "invalid_test_group", "Nhóm hai")


async def test_invalid_payload_not_retried(world: World, caplog: pytest.LogCaptureFixture) -> None:
    job_id = await world.enqueue(lambda body: body.update(compileCommand="rm -rf secret-dir"))
    await assert_rejected(world, job_id, "internal_error")
    [failed] = events(caplog, "runner_job_failed")
    assert failed["problems"] == ["compileCommand: value_error"]
    assert "secret-dir" not in caplog.text


@pytest.mark.parametrize("change", [{"size": 1}, {"sha256": "0" * 64}])
async def test_file_mismatch_logged(
    world: World, caplog: pytest.LogCaptureFixture, change: dict
) -> None:
    job_id = await world.enqueue(lambda body: body["files"][0].update(change))
    await assert_rejected(world, job_id, "storage_not_found")
    assert events(caplog, "submission_file_mismatch") == [
        {"jobId": job_id, "file": "charging.cpp", "storageId": SOURCE_ID}
    ]


async def test_sandbox_down_logged_once(world: World, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO):
        world.sandbox.unavailable = True
        for _ in range(3):
            assert await run_once(world.deps) is False
        assert len(events(caplog, "sandbox_unavailable")) == 1
        world.sandbox.unavailable = False
        for _ in range(2):
            assert await run_once(world.deps) is False
        assert len(events(caplog, "sandbox_available")) == 1
        world.sandbox.unavailable = True
        await run_once(world.deps)
        assert len(events(caplog, "sandbox_unavailable")) == 2


async def test_sandbox_down_does_not_claim(world: World) -> None:
    job_id = await world.enqueue()
    world.sandbox.unavailable = True
    assert await run_once(world.deps) is False
    job = await world.job(job_id)
    assert job.status == "queued" and job.attempts == 0


async def test_sandbox_error_mid_run_requeues(world: World) -> None:
    def dies(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        raise SandboxUnavailable("daemon chết")

    world.use(dies)
    job_id = await world.enqueue()
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.status == "queued" and job.attempts == 1
    raw = await world.db.jobs.find_one({"_id": ObjectId(job_id)})
    assert raw["availableAt"] == world.clock.now + timedelta(seconds=30)
    for _ in range(2):
        world.clock.advance(120)
        await run_once(world.deps)
    job = await world.job(job_id)
    assert job.status == "failed" and job.error is not None
    assert job.error.code == "attempts_exhausted" and job.attempts == 3


async def test_leftovers_are_removed_when_the_sandbox_is_back(world: World) -> None:
    """Lượt hỏng có thể để lại container còn chạy; dọn trước khi nhận job kế tiếp."""
    await run_once(world.deps)
    assert world.sandbox.cleanups == 0

    def dies(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        raise SandboxUnavailable("daemon chết")

    world.use(dies)
    await world.enqueue()
    await run_once(world.deps)
    assert world.sandbox.cleanups == 0
    await run_once(world.deps)
    await run_once(world.deps)
    assert world.sandbox.cleanups == 1
    world.sandbox.unavailable = True
    await run_once(world.deps)
    world.sandbox.unavailable = False
    await run_once(world.deps)
    assert world.sandbox.cleanups == 2


async def test_unexpected_error_is_logged_once_and_retried(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    secret = "NOI-DUNG-BAI-NOP"

    def bug(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        raise RuntimeError(secret)

    world.use(bug)
    job_id = await world.enqueue()
    await run_once(world.deps)
    assert (await world.job(job_id)).status == "queued"
    [record] = [r for r in caplog.records if r.levelno >= logging.WARNING]
    assert record.getMessage() == "runner_job_failed"
    # thông báo của ngoại lệ có thể chứa nội dung bài nộp
    assert record.exc_info is None and secret not in JsonFormatter().format(record)
    assert (record.fields["code"], record.fields["error"]) == ("internal_error", "RuntimeError")
    assert any(frame.endswith(" bug") for frame in record.fields["frames"])


async def test_staged_size_breach_logs_its_numbers(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def too_large(*_: object) -> None:
        raise StagedFilesTooLarge(3_000_000, 4, 2_000_000)

    monkeypatch.setattr(runner.worker, "_check", too_large)
    job_id = await world.enqueue()
    await run_once(world.deps)
    assert (await world.job(job_id)).status == "failed"
    assert events(caplog, "runner_job_failed") == [
        {
            "jobId": job_id,
            "code": "invalid_starter",
            "stagedBytes": 3_000_000,
            "maxBytes": 2_000_000,
            "builds": 4,
        }
    ]


async def test_lost_lease_not_overwritten(world: World, caplog: pytest.LogCaptureFixture) -> None:
    """Job bị `runner` khác nhận lại ngay trước khi lượt cũ ghi kết quả."""
    reclaimed: list[ClaimedJob | None] = []
    other = world.new_queue()

    class LateQueue(JobQueue):
        async def complete(self, claimed: ClaimedJob, result: dict) -> bool:
            world.clock.advance(121)
            reclaimed.append(await other.claim(types=("assessment",)))
            return await super().complete(claimed, result)

    job_id = await world.enqueue()
    late = LateQueue(world.db, lease_s=120, max_attempts=3, clock=world.clock)
    with caplog.at_level(logging.INFO):
        await run_once(world.build(late))
    assert reclaimed[0] is not None
    job = await world.job(job_id)
    assert job.status == "running" and job.result is None and job.attempts == 2
    assert len(events(caplog, "lease_lost")) == 1
    assert events(caplog, "runner_job_finished") == []
    assert await other.complete(reclaimed[0], {"from": "other"}) is True


async def test_lost_lease_stops_the_run(world: World) -> None:
    loop = asyncio.get_running_loop()
    other = world.new_queue()

    def reclaim_then_pass(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        if len(world.sandbox.runs) == 1:
            world.clock.advance(121)
            claim = other.claim(types=("assessment",))
            assert asyncio.run_coroutine_threadsafe(claim, loop).result(5) is not None
        return all_pass(run, files)

    world.use(reclaim_then_pass)
    job_id = await world.enqueue()
    await run_once(world.deps)
    assert len(world.sandbox.runs) == 1 and world.sandbox.open_workspaces == 0
    job = await world.job(job_id)
    assert job.status == "running" and job.error is None and job.attempts == 2


async def test_stage_and_lease_move_after_every_container(world: World) -> None:
    loop = asyncio.get_running_loop()
    seen: list[tuple[str, datetime]] = []

    def observe(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        read = world.db.jobs.find_one({"type": "assessment"})
        raw = asyncio.run_coroutine_threadsafe(read, loop).result(5)
        seen.append((raw["stage"], raw["lockedUntil"]))
        world.clock.advance(60)
        return all_pass(run, files)

    world.use(observe)
    await world.enqueue()
    await run_once(world.deps)
    assert [stage for stage, _ in seen] == ["compile"] * 2 + ["tests"] * 4
    locks = [locked for _, locked in seen]
    assert all(b - a == timedelta(seconds=60) for a, b in itertools.pairwise(locks))


async def test_ignores_ingestion_jobs(world: World) -> None:
    job, _ = await world.queue.enqueue_ingestion("665f00000000000000000101", {})
    assert await run_once(world.deps) is False
    assert (await world.job(job.job_id)).status == "queued"


async def test_run_forever_stops(world: World, caplog: pytest.LogCaptureFixture) -> None:
    job_id = await world.enqueue()
    stop = asyncio.Event()
    with caplog.at_level(logging.INFO):
        task = asyncio.create_task(run_forever(world.deps, stop))
        for _ in range(100):
            if (await world.job(job_id)).status == "succeeded":
                break
            await asyncio.sleep(0.05)
        started = time.monotonic()
        stop.set()
        await asyncio.wait_for(task, 2)
    assert time.monotonic() - started < 2
    assert (await world.job(job_id)).status == "succeeded"
    assert len(events(caplog, "runner_alive")) >= 1


async def test_run_forever_survives_a_queue_error(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    stop = asyncio.Event()

    class FlakyQueue(JobQueue):
        async def claim(self, *, types, stages=None):
            stop.set()
            raise ConnectionError("NOI-DUNG-BAI-NOP")

    flaky = FlakyQueue(world.db, lease_s=120, max_attempts=3)
    await asyncio.wait_for(run_forever(world.build(flaky), stop), 2)
    [record] = [r for r in caplog.records if r.getMessage() == "runner_loop_error"]
    assert record.exc_info is None and "NOI-DUNG" not in JsonFormatter().format(record)
    assert record.fields["error"] == "ConnectionError"


def test_crash_is_logged_without_its_message(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def broken(*_: object) -> None:
        raise RuntimeError("NOI-DUNG-BAI-NOP")

    monkeypatch.setenv("MONGODB_URI", "mongodb://127.0.0.1:1")
    monkeypatch.setenv("MONGODB_DB", "x")
    sandbox = SimpleNamespace(cleanup_leftovers=lambda: 0)
    monkeypatch.setattr(runner.worker.DockerSandbox, "from_env", lambda **_: sandbox)
    monkeypatch.setattr(runner.worker, "_run", broken)
    assert runner.worker.main([]) == 1
    [record] = [r for r in caplog.records if r.getMessage() == "runner_crashed"]
    assert record.exc_info is None and "NOI-DUNG" not in JsonFormatter().format(record)
    assert record.fields["error"] == "RuntimeError"


async def test_alive_stops_while_the_runner_is_stuck(
    world: World, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("runner.worker.ALIVE_INTERVAL_S", 0.02)
    hanging, release = threading.Event(), threading.Event()

    def hangs(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        hanging.set()
        release.wait(60)
        return all_pass(run, files)

    async def until(condition: Callable[[], bool]) -> None:
        async with asyncio.timeout(30):
            while not condition():
                await asyncio.sleep(0.01)

    def alive() -> list[dict]:
        return events(caplog, "runner_alive")

    def stuck() -> list[dict]:
        return events(caplog, "runner_stuck")

    world.use(hangs)
    job_id = await world.enqueue()
    lease_s = world.deps.settings.lease_s
    stop = asyncio.Event()
    with caplog.at_level(logging.INFO):
        task = asyncio.create_task(run_forever(world.deps, stop))
        try:
            # Bước đang treo nhưng chưa quá lease: vẫn báo "còn sống" kèm job.
            await until(hanging.is_set)
            await until(lambda: alive()[-1:] == [{"jobId": job_id}])
            assert stuck() == []
            # Lùi mốc thay cho chờ hết lease: máy chậm không làm đổi kết quả.
            world.deps.activity.at -= lease_s + 1
            before = len(alive())
            await until(lambda: len(stuck()) >= 5)
            assert all(e["jobId"] == job_id and e["idleS"] > lease_s for e in stuck())
            assert len(alive()) == before
        finally:
            release.set()
        # Chạy tiếp được: xong job rồi lại báo "còn sống", không kèm job.
        await until(lambda: alive()[-1:] == [{"jobId": None}])
        assert (await world.job(job_id)).status == "succeeded"
        stop.set()
        await asyncio.wait_for(task, 30)


def test_sigterm_ends_a_stuck_runner_within_the_budget() -> None:
    """Tiến trình thật: luồng gọi Docker treo thì Python không tự thoát được."""
    script = """
import time
from runner import worker
class Stuck:
    image = "x"
    def cleanup_leftovers(self): return 0
    def ping(self):
        print("pinging", flush=True)
        time.sleep(60)
worker.DockerSandbox.from_env = lambda **_: Stuck()
worker.SHUTDOWN_S = 1
raise SystemExit(worker.main([]))
"""
    env = {**os.environ, "MONGODB_URI": "mongodb://127.0.0.1:1", "MONGODB_DB": "x"}
    process = subprocess.Popen(
        [sys.executable, "-c", script],
        env=env,
        cwd=Path(__file__).parents[2],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        assert process.stdout is not None and process.stdout.readline() == "pinging\n"
        started = time.monotonic()
        process.send_signal(signal.SIGTERM)
        _, stderr = process.communicate(timeout=10)
    finally:
        process.kill()
    assert time.monotonic() - started < 5
    assert process.returncode == 1 and "runner_stop_forced" in stderr


async def test_logs_carry_request_id(world: World) -> None:
    seen: list[tuple[str, str | None]] = []

    class Recorder(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            seen.append((record.getMessage(), request_id_var.get()))

    def in_thread(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        seen.append(("thread", request_id_var.get()))
        return all_pass(run, files)

    world.use(in_thread)
    await world.enqueue()
    handler = Recorder()
    target = logging.getLogger("ai.runner")
    level = target.level
    target.addHandler(handler)
    target.setLevel(logging.INFO)
    try:
        await run_once(world.deps)
    finally:
        target.removeHandler(handler)
        target.setLevel(level)
    assert {name for name, _ in seen} == {"runner_job_started", "thread", "runner_job_finished"}
    assert {request_id for _, request_id in seen} == {"req-12345678"}
    assert request_id_var.get() is None
