import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId

from jobs.queue import (
    AI_WORKER_STAGES,
    ASSESSMENT_STAGES,
    RUNNER_STAGES,
    ClaimedJob,
    JobError,
    JobQueue,
)

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

DOC = "665f00000000000000000101"
SUB = "65f0c0ffee000000000a0001"
OTHER_SUB = "65f0c0ffee000000000a0002"
ASSESSMENT = ("assessment",)
RUNNER = {"assessment": RUNNER_STAGES}
AI_WORKER = {"assessment": AI_WORKER_STAGES}
LEASE_S = 300


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 11, 8, 0, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
async def queue(db, clock: Clock) -> JobQueue:
    q = JobQueue(db, lease_s=LEASE_S, max_attempts=3, clock=clock)
    await q.ensure_indexes()
    return q


async def raw_job(db, job_id: str) -> dict:
    return await db.jobs.find_one({"_id": ObjectId(job_id)})


async def handed_off(queue: JobQueue, submission_id: str = SUB) -> str:
    """Job đánh giá đã qua nửa `runner`, đang chờ `ai-worker`."""
    job, _ = await queue.enqueue_assessment(submission_id, {})
    claimed = await queue.claim(types=ASSESSMENT, stages=RUNNER)
    assert claimed is not None and claimed.job.job_id == job.job_id
    assert await queue.hand_off(claimed, stage="review", result={"rules": {}})
    return job.job_id


def test_each_stage_belongs_to_one_worker() -> None:
    assert (*RUNNER_STAGES, *AI_WORKER_STAGES, "done") == ASSESSMENT_STAGES


async def test_claim_filters_type_and_stage(queue: JobQueue) -> None:
    in_review = await handed_off(queue)
    waiting, _ = await queue.enqueue_assessment(OTHER_SUB, {})
    ingestion, _ = await queue.enqueue_ingestion(DOC, {})

    both = ("ingestion", "assessment")
    taken = [await queue.claim(types=both, stages=AI_WORKER) for _ in range(3)]
    assert {c.job.job_id for c in taken if c} == {ingestion.job_id, in_review}
    assert taken[2] is None

    for_runner = await queue.claim(types=ASSESSMENT, stages=RUNNER)
    assert for_runner is not None and for_runner.job.job_id == waiting.job_id
    assert await queue.claim(types=ASSESSMENT, stages=RUNNER) is None


async def test_claim_without_stages_is_unchanged(queue: JobQueue) -> None:
    in_review = await handed_off(queue)
    ingestion, _ = await queue.enqueue_ingestion(DOC, {})
    claimed = await queue.claim(types=("ingestion",))
    assert claimed is not None and claimed.job.job_id == ingestion.job_id
    any_stage = await queue.claim(types=ASSESSMENT)
    assert any_stage is not None and any_stage.job.job_id == in_review
    with pytest.raises(ValueError):
        await queue.claim(types=())


async def test_hand_off_requeues_for_next_worker(db, queue: JobQueue, clock: Clock) -> None:
    job, _ = await queue.enqueue_assessment(SUB, {})
    claimed = await queue.claim(types=ASSESSMENT, stages=RUNNER)
    assert claimed is not None and claimed.job.attempts == 1
    clock.advance(5)
    assert await queue.hand_off(claimed, stage="review", result={"rules": {}}) is True

    raw = await raw_job(db, job.job_id)
    assert (raw["status"], raw["stage"], raw["attempts"]) == ("queued", "review", 0)
    assert raw["result"] == {"rules": {}}
    assert raw["availableAt"] == raw["updatedAt"] == clock.now
    assert "leaseToken" not in raw and "lockedUntil" not in raw
    assert await queue.hand_off(claimed, stage="review", result={}) is False


async def test_hand_off_after_lost_lease_is_rejected(db, queue: JobQueue, clock: Clock) -> None:
    job, _ = await queue.enqueue_assessment(SUB, {})
    old = await queue.claim(types=ASSESSMENT, stages=RUNNER)
    assert old is not None
    clock.advance(LEASE_S + 1)
    new = await queue.claim(types=ASSESSMENT, stages=RUNNER)
    assert new is not None
    before = await raw_job(db, job.job_id)
    assert await queue.hand_off(old, stage="review", result={"rules": {}}) is False
    assert await raw_job(db, job.job_id) == before
    assert (before["stage"], before["result"]) == ("queued", None)


async def test_one_winner_after_hand_off(queue: JobQueue) -> None:
    job_id = await handed_off(queue)
    claims = await asyncio.gather(
        *(queue.claim(types=ASSESSMENT, stages=AI_WORKER) for _ in range(5))
    )
    winners = [c for c in claims if c is not None]
    assert [c.job.job_id for c in winners] == [job_id]
    assert winners[0].job.attempts == 1 and winners[0].job.result == {"rules": {}}


async def test_runner_reclaims_after_crash_in_static(queue: JobQueue, clock: Clock) -> None:
    await queue.enqueue_assessment(SUB, {})
    claimed = await queue.claim(types=ASSESSMENT, stages=RUNNER)
    assert claimed is not None and await queue.heartbeat(claimed, "static")
    clock.advance(LEASE_S + 1)
    assert await queue.claim(types=ASSESSMENT, stages=AI_WORKER) is None
    again = await queue.claim(types=ASSESSMENT, stages=RUNNER)
    assert again is not None and again.job.attempts == 2


async def test_exhausted_only_for_own_stages(queue: JobQueue, clock: Clock) -> None:
    job_id = await handed_off(queue)
    # 3 lần thử, thêm một lần chỉ để giữ kết quả của `runner`
    for attempt in (1, 2, 3, 4):
        claimed = await queue.claim(types=ASSESSMENT, stages=AI_WORKER)
        assert claimed is not None and claimed.job.attempts == attempt
        clock.advance(LEASE_S + 1)

    assert await queue.claim(types=ASSESSMENT, stages=RUNNER) is None
    untouched = await queue.get(job_id)
    assert untouched is not None and untouched.status == "running"

    assert await queue.claim(types=ASSESSMENT, stages=AI_WORKER) is None
    failed = await queue.get(job_id)
    assert failed is not None and failed.status == "failed"
    assert failed.error is not None and failed.error.code == "attempts_exhausted"


async def test_resubmitted_failed_job_starts_over(queue: JobQueue) -> None:
    job_id = await handed_off(queue)
    claimed = await queue.claim(types=ASSESSMENT, stages=AI_WORKER)
    assert claimed is not None
    await queue.fail(claimed, JobError("internal_error", "x"), retryable=False)
    failed = await queue.get(job_id)
    assert failed is not None and (failed.status, failed.stage) == ("failed", "review")

    again, created = await queue.enqueue_assessment(SUB, {})
    assert created is False and again.job_id == job_id
    assert (again.status, again.stage, again.attempts) == ("queued", "queued", 0)
    assert again.result is None


async def test_claim_reports_a_lost_lease(db, queue: JobQueue, clock: Clock) -> None:
    async def claim() -> ClaimedJob:
        claimed = await queue.claim(types=ASSESSMENT, stages=RUNNER)
        assert claimed is not None
        raw = await raw_job(db, claimed.job.job_id)
        assert raw["leaseToken"] == claimed.lease_token
        assert (raw["status"], raw["attempts"], raw["updatedAt"]) == (
            claimed.job.status,
            claimed.job.attempts,
            claimed.job.updated_at,
        )
        return claimed

    await queue.enqueue_assessment(SUB, {})
    first = await claim()
    assert first.after_lost_lease is False
    assert (first.job.status, first.job.attempts) == ("running", 1)

    clock.advance(LEASE_S + 1)
    second = await claim()
    assert second.after_lost_lease is True and second.job.attempts == 2
    assert second.lease_token != first.lease_token

    await queue.fail(second, JobError("sandbox_unavailable", "x"), retryable=True)
    clock.advance(1000)
    third = await claim()
    assert third.after_lost_lease is False and third.job.attempts == 3


async def test_retry_keeps_review_stage(queue: JobQueue, clock: Clock) -> None:
    job_id = await handed_off(queue)
    claimed = await queue.claim(types=ASSESSMENT, stages=AI_WORKER)
    assert claimed is not None
    error = JobError("provider_unavailable", "x")
    await queue.fail(claimed, error, retryable=True, requeue_stage="review")
    job = await queue.get(job_id)
    assert job is not None and (job.status, job.stage) == ("queued", "review")
    assert job.result == {"rules": {}}

    clock.advance(1000)
    assert await queue.claim(types=ASSESSMENT, stages=RUNNER) is None
    again = await queue.claim(types=ASSESSMENT, stages=AI_WORKER)
    assert again is not None and again.job.attempts == 2


@pytest.mark.parametrize(
    "claim_args",
    [
        {"types": ("ingestion", "assessment"), "stages": AI_WORKER},
        {"types": ASSESSMENT, "stages": RUNNER},
    ],
    ids=["ai-worker", "runner"],
)
async def test_idle_claim_does_not_read_finished_jobs(
    db, queue: JobQueue, clock: Clock, claim_args: dict
) -> None:
    await db.jobs.insert_many(
        [
            {
                "idempotencyKey": f"assessment:{i}",
                "type": "assessment",
                "status": "succeeded",
                "stage": "done",
                "attempts": 1,
                "availableAt": clock.now,
            }
            for i in range(200)
        ]
    )
    await db.command("profile", 2)
    try:
        assert await queue.claim(**claim_args) is None
    finally:
        await db.command("profile", 0)
    polls = await db["system.profile"].find({"ns": f"{db.name}.jobs"}).to_list()
    assert len(polls) == 2  # đánh dấu job hết lượt, rồi nhận job
    assert sum(poll["docsExamined"] for poll in polls) == 0
