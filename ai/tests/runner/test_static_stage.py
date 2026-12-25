"""S4 trong `runner`: ghép cppcheck với lizard rồi chuyển job sang `ai-worker` (H2)."""

import asyncio
import logging
from collections.abc import Mapping

import pytest
from pipeline_fixtures import make_input
from test_runner_worker import SETTINGS, SOURCE_ID, World, clean_cppcheck, events

from evaluation.fixture_zips import FIXTURES_DIR
from jobs.queue import RUNNER_STAGES, ClaimedJob
from pipelines.isolation import ChildTimeout
from runner.docker_sandbox import SandboxImageMissing
from runner.models import OutcomeResultView
from runner.sandbox import (
    FakeSandbox,
    SandboxResult,
    SandboxRun,
    SandboxUnavailable,
    fake_result,
)
from runner.static_stage import run_static_stage
from runner.worker import run_once

HIGH_CCN = (
    FIXTURES_DIR / "sample-solutions" / "static-faults" / "high-ccn" / "charging.cpp"
).read_bytes()
ONE_ERROR = (
    b'<results version="2"><errors><error id="memleak" severity="error" msg="ro ri" '
    b'file0="/work/src/charging.cpp"><location file="/work/src/charging.cpp" line="7"/>'
    b"</error></errors></results>"
)


@pytest.fixture
def world(db) -> World:
    return World(db)


class StaticSandboxDown(FakeSandbox):
    def __init__(self, error: SandboxUnavailable) -> None:
        super().__init__(clean_cppcheck, image="static:test")
        self.error = error

    def ping(self) -> None:
        raise self.error


async def no_beat() -> None:
    pass


def as_assessment(body: dict) -> None:
    body["mode"] = "assessment"


def use_static(world: World, sandbox: FakeSandbox) -> None:
    world.static_sandbox = sandbox
    world.deps = world.build()


@pytest.mark.anyio
async def test_static_result_shape() -> None:
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=ONE_ERROR), image="static:test")
    inp = make_input(mode="assessment", submitted={"charging.cpp": HIGH_CCN})
    beats: list[int] = []

    async def beat() -> None:
        beats.append(len(sandbox.runs))

    result = await run_static_stage(inp, sandbox, SETTINGS, beat)
    assert beats == [0, 1]  # một lần trước cppcheck, một lần trước lizard
    assert result.image == "static:test" and result.cppcheck.error_count == 1
    assert result.lizard_status == "ok"
    assert max(item.ccn for item in result.functions) >= 15
    dumped = result.model_dump(by_alias=True)
    assert dumped["cppcheck"]["errorCount"] == 1 and dumped["lizardStatus"] == "ok"


@pytest.mark.anyio
async def test_only_submit_files_are_measured() -> None:
    submitted = {
        "charging.cpp": b"int a() { return 1; }\xff",
        "other.cpp": b"int b() { return 1; }",
    }
    inp = make_input(mode="assessment", submitted=submitted)
    result = await run_static_stage(inp, FakeSandbox(clean_cppcheck), SETTINGS, no_beat)
    assert [(item.file, item.name) for item in result.functions] == [("charging.cpp", "a")]


@pytest.mark.anyio
async def test_lizard_timeout_is_tool_error(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def times_out(sources: Mapping[str, str], *, max_functions: int, timeout_s: float) -> None:
        assert (max_functions, timeout_s) == (200, 20.0)
        raise ChildTimeout

    monkeypatch.setattr("runner.static_stage.measure_functions_isolated", times_out)
    inp = make_input(mode="assessment")
    result = await run_static_stage(inp, FakeSandbox(clean_cppcheck), SETTINGS, no_beat)
    assert result.lizard_status == "tool_error" and result.functions == []
    assert result.cppcheck.status == "ok"
    [failed] = events(caplog, "lizard_failed")
    assert failed["code"] == "ChildTimeout" and "submissionId" not in failed


@pytest.mark.mongo
@pytest.mark.anyio
async def test_assessment_job_is_handed_to_review(world: World) -> None:
    job_id = await world.enqueue(as_assessment)
    assert await run_once(world.deps) is True
    job = await world.job(job_id)
    assert (job.status, job.stage, job.attempts) == ("queued", "review", 0)
    result = OutcomeResultView.model_validate(job.result)
    assert result.rules.ok and result.compile.ok and result.summary.tests_passed == 2
    assert result.static is not None and result.static.image == "static:test"
    assert [item.name for item in result.static.functions] == ["cost"]
    assert result.criteria == [] and result.review is None


@pytest.mark.mongo
@pytest.mark.anyio
async def test_long_class_name_does_not_fail_the_job(world: World) -> None:
    methods = "".join(f"int f{number}() {{ return {number}; }}\n" for number in range(200))
    world.files[SOURCE_ID] = f"struct {'N' * 100_000} {{\n{methods}}};\n".encode()
    job_id = await world.enqueue(as_assessment)
    await run_once(world.deps)
    job = await world.job(job_id)
    assert (job.status, job.stage) == ("queued", "review"), job.error
    result = OutcomeResultView.model_validate(job.result)
    assert result.static is not None and len(result.static.functions) == 200


@pytest.mark.mongo
@pytest.mark.anyio
async def test_self_check_has_no_static_stage(world: World) -> None:
    job_id = await world.enqueue()
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    assert set(job.result) == {
        *("schemaVersion", "mode", "summary", "rules", "compile", "tests", "environment"),
    }
    assert world.static_sandbox.staged == []


@pytest.mark.mongo
@pytest.mark.anyio
async def test_static_stage_runs_when_the_build_fails(world: World) -> None:
    world.use(lambda run, files: fake_result(1, stderr=b"error"))
    job_id = await world.enqueue(as_assessment)
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.stage == "review" and job.result is not None
    assert job.result["compile"]["ok"] is False
    assert job.result["static"]["cppcheck"]["status"] == "ok"


@pytest.mark.mongo
@pytest.mark.anyio
async def test_lease_lost_during_static_does_not_hand_off(
    world: World, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    loop = asyncio.get_running_loop()
    other = world.new_queue()
    reclaimed: list[ClaimedJob | None] = []

    def reclaim(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        world.clock.advance(121)
        claim = other.claim(types=("assessment",), stages={"assessment": RUNNER_STAGES})
        reclaimed.append(asyncio.run_coroutine_threadsafe(claim, loop).result(5))
        return clean_cppcheck(run, files)

    def never(*args: object, **kwargs: object) -> None:
        raise AssertionError("mất lease mà vẫn chạy lizard")

    monkeypatch.setattr("runner.static_stage.measure_functions_isolated", never)
    use_static(world, FakeSandbox(reclaim))
    job_id = await world.enqueue(as_assessment)
    with caplog.at_level(logging.INFO):
        await run_once(world.deps)
    assert reclaimed[0] is not None
    job = await world.job(job_id)
    assert (job.status, job.stage, job.attempts) == ("running", "static", 2)
    assert job.result is None and job.error is None
    assert len(events(caplog, "lease_lost")) == 1


@pytest.mark.mongo
@pytest.mark.anyio
async def test_cppcheck_failure_still_hands_off(world: World) -> None:
    use_static(world, FakeSandbox(lambda run, files: fake_result(None, timed_out=True)))
    job_id = await world.enqueue(as_assessment)
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.stage == "review" and job.result is not None
    cppcheck = job.result["static"]["cppcheck"]
    assert (cppcheck["status"], cppcheck["reason"]) == ("tool_error", "tool_failed")
    assert job.result["static"]["lizardStatus"] == "ok"


@pytest.mark.mongo
@pytest.mark.anyio
async def test_runner_never_claims_review_stage(world: World) -> None:
    job_id = await world.enqueue(as_assessment)
    assert await run_once(world.deps) is True
    world.clock.advance(3600)
    assert await run_once(world.deps) is False
    job = await world.job(job_id)
    assert (job.status, job.stage) == ("queued", "review")


@pytest.mark.mongo
@pytest.mark.anyio
async def test_missing_static_image_only_degrades_assessments(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    use_static(world, StaticSandboxDown(SandboxImageMissing("thiếu image")))
    self_check = await world.enqueue()
    await run_once(world.deps)
    assert (await world.job(self_check)).status == "succeeded"
    assert events(caplog, "static_image_missing") == []

    def second(body: dict) -> None:
        as_assessment(body)
        body["submissionId"] = "65f0c0ffee000000000a0002"

    job_id = await world.enqueue(second)
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.stage == "review" and job.result is not None
    static = job.result["static"]
    assert static["cppcheck"] == {
        "status": "tool_error",
        "reason": "image_missing",
        "errorCount": 0,
        "warningCount": 0,
        "findings": [],
    }
    assert static["lizardStatus"] == "ok" and static["image"] == "static:test"
    assert events(caplog, "static_image_missing") == [{"image": "static:test"}]


@pytest.mark.mongo
@pytest.mark.anyio
async def test_static_sandbox_down_requeues(world: World) -> None:
    use_static(world, StaticSandboxDown(SandboxUnavailable("daemon chết")))
    world.files[SOURCE_ID] = b"int cost() { return 1; }\n"
    job_id = await world.enqueue(as_assessment)
    await run_once(world.deps)
    job = await world.job(job_id)
    assert (job.status, job.stage, job.attempts) == ("queued", "queued", 1)
    assert job.result is None and world.deps.sandbox_state.needs_cleanup is True
