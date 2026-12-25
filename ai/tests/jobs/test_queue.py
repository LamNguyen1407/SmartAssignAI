import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId
from conftest import make_settings
from pymongo.errors import OperationFailure

from app.deps import build_deps, close_deps
from jobs.queue import JobCount, JobErased, JobError, JobQueue, idempotency_key

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

DOC = "665f00000000000000000101"
TYPES = ("ingestion",)
SUB = "65f0c0ffee000000000a0001"
ASSESSMENT = ("assessment",)


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 11, 8, 0, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


def _queue(db, clock: Clock | None = None, *, max_attempts: int = 3) -> JobQueue:
    return JobQueue(db, lease_s=300, max_attempts=max_attempts, clock=clock or Clock())


async def test_enqueue_is_idempotent_per_document(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    first, created1 = await q.enqueue_ingestion(DOC, {"a": 1})
    second, created2 = await q.enqueue_ingestion(DOC, {"a": 2})
    assert created1 is True and created2 is False
    assert first.job_id == second.job_id
    assert first.status == "queued" and first.stage == "queued" and first.document_id == DOC


async def test_concurrent_enqueue_creates_one_job(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    results = await asyncio.gather(*(q.enqueue_ingestion(DOC, {}) for _ in range(5)))
    assert len({job.job_id for job, _ in results}) == 1
    assert sum(created for _, created in results) == 1
    assert await db.jobs.count_documents({}) == 1


async def test_failed_job_is_requeued_on_enqueue(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    job, _ = await q.enqueue_ingestion(DOC, {})
    claimed = await q.claim(types=TYPES)
    assert claimed is not None
    await q.fail(claimed, JobError("no_text_layer", "x"), retryable=False)
    again, created = await q.enqueue_ingestion(DOC, {})
    assert created is False and again.job_id == job.job_id
    assert again.status == "queued" and again.attempts == 0
    assert again.error is None and again.stage == "queued"


async def test_canceled_job_is_not_requeued(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    job, _ = await q.enqueue_ingestion(DOC, {})
    await q.cancel_for_document(DOC)
    again, created = await q.enqueue_ingestion(DOC, {})
    assert created is False and again.job_id == job.job_id
    assert again.status == "failed" and again.error is not None
    assert again.error.code == "canceled"


async def test_build_deps_creates_unique_job_index(mongo_uri: str) -> None:
    name_a, name_b = f"t_{uuid.uuid4().hex[:12]}", f"t_{uuid.uuid4().hex[:12]}"
    with_idx = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=name_a))
    without = await build_deps(
        make_settings(mongodb_uri=mongo_uri, mongodb_db=name_b), create_indexes=False
    )
    try:
        info = await with_idx.db.jobs.index_information()
        assert any(i.get("unique") and i["key"] == [("idempotencyKey", 1)] for i in info.values())
        info = await without.db.jobs.index_information()
        assert not any(i["key"] == [("idempotencyKey", 1)] for i in info.values())
    finally:
        await with_idx.client.drop_database(name_a)
        await without.client.drop_database(name_b)
        await close_deps(with_idx)
        await close_deps(without)


def test_idempotency_key_format() -> None:
    assert idempotency_key("ingestion", "665f0101") == "ingestion:665f0101"
    assert idempotency_key("assessment", "s1", "abc") == "assessment:s1:abc"


async def test_concurrent_claim_gives_job_to_one_worker(db) -> None:
    q = _queue(db)
    await q.enqueue_ingestion(DOC, {})
    results = await asyncio.gather(*(q.claim(types=TYPES) for _ in range(5)))
    assert sum(r is not None for r in results) == 1


async def test_claim_only_takes_listed_types(db) -> None:
    q = _queue(db)
    job, _ = await q.enqueue_ingestion(DOC, {})
    await db.jobs.update_one({"_id": ObjectId(job.job_id)}, {"$set": {"type": "assessment"}})
    assert await q.claim(types=TYPES) is None
    still = await q.get(job.job_id)
    assert still is not None and still.status == "queued" and still.attempts == 0
    taken = await q.claim(types=("assessment",))
    assert taken is not None
    with pytest.raises(ValueError):
        await q.claim(types=())


async def test_expired_lease_can_be_reclaimed_and_old_token_loses(db) -> None:
    clock = Clock()
    q = _queue(db, clock)
    await q.enqueue_ingestion(DOC, {})
    old = await q.claim(types=TYPES)
    assert old is not None
    clock.advance(299)
    assert await q.claim(types=TYPES) is None
    clock.advance(2)
    new = await q.claim(types=TYPES)
    assert new is not None and new.lease_token != old.lease_token
    assert new.job.attempts == 2
    assert await q.complete(old, {"x": 1}) is False
    assert await q.heartbeat(old, "embedding") is False
    assert await q.heartbeat(new, "embedding") is True


async def test_retryable_failure_requeues_with_backoff(db) -> None:
    clock = Clock()
    q = _queue(db, clock)
    job, _ = await q.enqueue_ingestion(DOC, {})
    for attempt in (1, 2):
        claimed = await q.claim(types=TYPES)
        assert claimed is not None and claimed.job.attempts == attempt
        await q.fail(claimed, JobError("provider_unavailable", "x"), retryable=True)
        raw = await db.jobs.find_one({"_id": ObjectId(job.job_id)})
        assert raw["status"] == "queued"
        assert raw["availableAt"] == clock.now + timedelta(seconds=30 * attempt)
        assert await q.claim(types=TYPES) is None
        clock.advance(30 * attempt)


async def test_retryable_failure_at_max_attempts_is_exhausted(db) -> None:
    clock = Clock()
    q = _queue(db, clock, max_attempts=3)
    job, _ = await q.enqueue_ingestion(DOC, {})
    for _ in range(3):
        claimed = await q.claim(types=TYPES)
        assert claimed is not None
        await q.fail(claimed, JobError("provider_unavailable", "x"), retryable=True)
        clock.advance(1000)
    final = await q.get(job.job_id)
    assert final is not None and final.status == "failed"
    assert final.error is not None and final.error.code == "attempts_exhausted"


async def test_claim_marks_expired_job_at_max_attempts_exhausted(db) -> None:
    clock = Clock()
    q = _queue(db, clock, max_attempts=3)
    job, _ = await q.enqueue_ingestion(DOC, {})
    for _ in range(3):
        assert await q.claim(types=TYPES) is not None
        clock.advance(301)
    assert await q.claim(types=TYPES) is None
    final = await q.get(job.job_id)
    assert final is not None and final.status == "failed"
    assert final.error is not None and final.error.code == "attempts_exhausted"
    raw = await db.jobs.find_one({"_id": ObjectId(job.job_id)})
    assert "leaseToken" not in raw


async def test_complete_sets_stage_done(db) -> None:
    q = _queue(db)
    job, _ = await q.enqueue_ingestion(DOC, {})
    claimed = await q.claim(types=TYPES)
    assert claimed is not None
    assert await q.heartbeat(claimed, "storing") is True
    mid = await q.get(job.job_id)
    assert mid is not None and mid.stage == "storing"
    assert await q.complete(claimed, {"unitCount": 1}) is True
    done = await q.get(job.job_id)
    assert done is not None and done.status == "succeeded" and done.stage == "done"
    assert done.result == {"unitCount": 1}

    other = _queue(db)
    await db.jobs.insert_one(
        {
            "idempotencyKey": "assessment:s1",
            "type": "assessment",
            "status": "queued",
            "stage": "queued",
            "attempts": 0,
            "documentId": None,
            "payload": {},
            "result": None,
            "error": None,
            "availableAt": datetime(2026, 12, 11, tzinfo=UTC),
            "createdAt": datetime(2026, 12, 11, tzinfo=UTC),
            "updatedAt": datetime(2026, 12, 11, tzinfo=UTC),
        }
    )
    claimed = await other.claim(types=("assessment",))
    assert claimed is not None and claimed.job.document_id is None
    assert await other.complete(claimed, {}) is True
    row = await db.jobs.find_one({"idempotencyKey": "assessment:s1"})
    assert row["stage"] == "done"


async def test_get_with_malformed_id_returns_none(db) -> None:
    q = _queue(db)
    job, _ = await q.enqueue_ingestion(DOC, {})
    assert await q.get("x") is None
    assert len(await q.query(["x", job.job_id])) == 1


async def test_permanent_failure_keeps_code(db) -> None:
    q = _queue(db)
    job, _ = await q.enqueue_ingestion(DOC, {})
    claimed = await q.claim(types=TYPES)
    assert claimed is not None
    await q.fail(claimed, JobError("no_text_layer", "PDF không có lớp chữ"), retryable=False)
    final = await q.get(job.job_id)
    assert final is not None and final.status == "failed"
    assert final.error == JobError("no_text_layer", "PDF không có lớp chữ")


async def test_cancel_for_document(db) -> None:
    q = _queue(db)
    job, _ = await q.enqueue_ingestion(DOC, {})
    claimed = await q.claim(types=TYPES)
    assert claimed is not None
    await q.cancel_for_document(DOC)
    final = await q.get(job.job_id)
    assert final is not None and final.status == "failed"
    assert final.error is not None and final.error.code == "canceled"
    assert await q.complete(claimed, {}) is False
    assert await q.heartbeat(claimed, "storing") is False


async def test_enqueue_after_delete_stays_canceled(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await q.cancel_for_document(DOC)
    job, created = await q.enqueue_ingestion(DOC, {"a": 1})
    assert created is False and job.status == "failed" and job.document_id == DOC
    assert job.type == "ingestion" and job.payload == {}
    assert job.error is not None and job.error.code == "canceled"
    assert await q.claim(types=TYPES) is None


async def test_delete_cancels_a_failed_job(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await q.enqueue_ingestion(DOC, {})
    claimed = await q.claim(types=TYPES)
    assert claimed is not None
    await q.fail(claimed, JobError("provider_unavailable", "x"), retryable=False)
    await q.cancel_for_document(DOC)
    job, created = await q.enqueue_ingestion(DOC, {})
    assert created is False and job.job_id == claimed.job.job_id
    assert job.status == "failed" and job.error is not None and job.error.code == "canceled"


async def test_cancel_twice_is_idempotent(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await q.cancel_for_document(DOC)
    before = await db.jobs.find_one({})
    await q.cancel_for_document(DOC)
    assert await db.jobs.count_documents({}) == 1
    assert await db.jobs.find_one({}) == before


async def test_enqueue_races_cancel(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    ids = [f"665f0000000000000001{i:04d}" for i in range(20)]
    for document_id in ids:
        await asyncio.gather(
            q.enqueue_ingestion(document_id, {}), q.cancel_for_document(document_id)
        )
    codes = [raw["error"]["code"] async for raw in db.jobs.find({"documentId": {"$in": ids}})]
    assert codes == ["canceled"] * 20
    assert await q.claim(types=TYPES) is None


async def test_delete_cancels_a_succeeded_job(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await q.enqueue_ingestion(DOC, {})
    claimed = await q.claim(types=TYPES)
    assert claimed is not None and await q.complete(claimed, {"unitCount": 1})
    await q.cancel_for_document(DOC)
    job, created = await q.enqueue_ingestion(DOC, {})
    assert created is False and job.job_id == claimed.job.job_id
    assert job.status == "failed" and job.result is None
    assert job.error is not None and job.error.code == "canceled"


async def test_enqueue_assessment_idempotent(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    job, created = await q.enqueue_assessment(SUB, {"a": 1})
    again, created_again = await q.enqueue_assessment(SUB, {"a": 2})
    assert created is True and created_again is False
    assert again.job_id == job.job_id and again.payload == {"a": 1}
    assert (job.type, job.status, job.stage) == ("assessment", "queued", "queued")
    assert job.submission_id == SUB and job.document_id is None


async def test_concurrent_enqueue_assessment_one_job(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    results = await asyncio.gather(*(q.enqueue_assessment(SUB, {}) for _ in range(5)))
    assert len({job.job_id for job, _ in results}) == 1
    assert await db.jobs.count_documents({"type": "assessment"}) == 1


async def test_failed_assessment_requeued(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    job, _ = await q.enqueue_assessment(SUB, {"a": 1})
    claimed = await q.claim(types=ASSESSMENT)
    assert claimed is not None
    await q.fail(claimed, JobError("invalid_starter", "x"), retryable=False)
    again, created = await q.enqueue_assessment(SUB, {"a": 2})
    assert created is False and again.job_id == job.job_id
    assert again.status == "queued" and again.attempts == 0 and again.error is None
    assert again.payload == {"a": 2} and again.submission_id == SUB


async def test_runner_claim_ignores_ingestion(db) -> None:
    q = _queue(db)
    job, _ = await q.enqueue_ingestion(DOC, {})
    assert await q.claim(types=ASSESSMENT) is None
    still = await q.get(job.job_id)
    assert still is not None and still.status == "queued"


async def test_stats_counts(db) -> None:
    clock = Clock()
    q = _queue(db, clock)
    await q.ensure_indexes()
    assert await q.stats() == []
    first = clock.now
    for number in range(2):
        await q.enqueue_ingestion(f"665f0000000000000000010{number}", {})
        clock.advance(60)
        claimed = await q.claim(types=TYPES)
        assert claimed is not None and await q.complete(claimed, {})
    await q.enqueue_assessment(SUB, {})
    assert await q.stats() == [
        JobCount("assessment", "queued", 1, clock.now),
        JobCount("ingestion", "succeeded", 2, first),
    ]


async def test_stats_leaves_out_deleted_documents(db) -> None:
    clock = Clock()
    q = _queue(db, clock)
    await q.ensure_indexes()
    documents = [f"665f0000000000000000010{number}" for number in range(3)]
    for document_id in documents:
        await q.enqueue_ingestion(document_id, {})
        claimed = await q.claim(types=TYPES)
        assert claimed is not None and await q.complete(claimed, {})
    await q.cancel_for_document(documents[0])
    await q.cancel_for_document("665f00000000000000000199")  # chưa từng nạp
    assert await q.stats() == [JobCount("ingestion", "succeeded", 2, clock.now)]

    await q.enqueue_ingestion("665f00000000000000000198", {})
    claimed = await q.claim(types=TYPES)
    assert claimed is not None
    await q.fail(claimed, JobError("no_text_layer", "x"), retryable=False)
    assert JobCount("ingestion", "failed", 1, clock.now) in await q.stats()


async def test_ingestion_job_has_no_submission(db) -> None:
    job, _ = await _queue(db).enqueue_ingestion(DOC, {})
    assert job.submission_id is None


async def test_delete_for_submission_removes_payload_logs_and_result(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    other = "65f0c0ffee000000000a0002"
    # khoá idempotent cho mỗi bài một job; bản ghi thừa của một lỗi cũ cũng phải mất
    now = Clock().now
    await db.jobs.insert_many(
        [
            {
                "idempotencyKey": f"k{index}",
                "type": "assessment",
                "status": status,
                "submissionId": submission_id,
                "payload": {"code": "int main() {}"},
                "result": {"compile": {"log": "error: x"}},
                "availableAt": now,
            }
            for index, (submission_id, status) in enumerate(
                [(SUB, "succeeded"), (SUB, "failed"), (other, "queued")]
            )
        ]
    )
    assert await q.delete_for_submission(SUB) == 2
    assert [raw["submissionId"] async for raw in db.jobs.find({})] == [other]
    assert await q.delete_for_submission(SUB) == 0


@pytest.mark.parametrize("step", ["runner", "ai-worker"])
async def test_deleting_a_running_assessment_leaves_nothing(db, step: str) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await q.enqueue_assessment(SUB, {"code": "x"})
    claimed = await q.claim(types=ASSESSMENT)
    assert claimed is not None
    if step == "ai-worker":
        assert await q.hand_off(claimed, stage="review", result={"s4": 1})
        claimed = await q.claim(types=ASSESSMENT)
        assert claimed is not None

    assert await q.delete_for_submission(SUB) == 1

    assert await q.heartbeat(claimed, "review") is False
    assert await q.hand_off(claimed, stage="review", result={"s4": 1}) is False
    assert await q.complete(claimed, {"score": 1}) is False
    await q.fail(claimed, JobError("internal_error", "x"), retryable=True)
    await q.fail(claimed, JobError("internal_error", "x"), retryable=False)
    assert await db.jobs.count_documents({}) == 0
    assert await q.claim(types=ASSESSMENT) is None


async def test_deleting_races_the_worker_writes(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    for index in range(20):
        submission_id = f"65f0c0ffee000000000b{index:04d}"
        await q.enqueue_assessment(submission_id, {"code": "x"})
        claimed = await q.claim(types=ASSESSMENT)
        assert claimed is not None
        write = (
            q.complete(claimed, {"score": 1})
            if index % 2
            else q.hand_off(claimed, stage="review", result={"s4": 1})
        )
        await asyncio.gather(
            q.heartbeat(claimed, "tests"), write, q.delete_for_submission(submission_id)
        )
    assert await db.jobs.count_documents({}) == 0


async def test_enqueue_whose_job_is_erased_meanwhile_does_not_bring_it_back(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await q.enqueue_assessment(SUB, {"code": "x"})

    class ErasedBeforeRead:
        """Lệnh xoá chen vào giữa lúc báo trùng khoá và lúc đọc lại job."""

        def __getattr__(self, name: str):
            return getattr(db.jobs, name)

        async def find_one(self, *args):
            await db.jobs.delete_many({"submissionId": SUB})
            return await db.jobs.find_one(*args)

    q._jobs = ErasedBeforeRead()  # type: ignore[assignment]
    with pytest.raises(JobErased) as caught:
        await q.enqueue_assessment(SUB, {"code": "x"})
    assert SUB not in str(caught.value)
    assert await db.jobs.count_documents({}) == 0


async def test_canceled_faq_job_keeps_no_text(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    payload = {"kind": "faq", "faq": {"seq": 1, "question": "cau hoi", "answer": "tra loi"}}
    await q.enqueue_ingestion(DOC, payload)
    claimed = await q.claim(types=TYPES)
    assert claimed is not None and await q.complete(claimed, {"unitCount": 1})

    await q.cancel_for_document(DOC)

    raw = await db.jobs.find_one({"documentId": DOC})
    assert raw["payload"] == {"kind": "faq"} and raw["error"]["code"] == "canceled"
    late, created = await q.enqueue_ingestion(DOC, payload)
    assert created is False and late.status == "failed" and "faq" not in late.payload
    assert await q.claim(types=TYPES) is None


def _removed_before_m6(document_id: str) -> dict:
    return {
        "idempotencyKey": idempotency_key("ingestion", document_id),
        "type": "ingestion",
        "status": "failed",
        "documentId": document_id,
        "payload": {"kind": "faq", "faq": {"seq": 1, "question": "cau hoi", "answer": "x"}},
        "error": {"code": "canceled", "message": "x"},
    }


async def test_removing_again_cleans_faq_removed_before_m6(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await db.jobs.insert_one(_removed_before_m6(DOC))
    await q.cancel_for_document(DOC)
    raw = await db.jobs.find_one({})
    assert raw["payload"] == {"kind": "faq"} and raw["error"]["code"] == "canceled"


async def test_scrub_cleans_faq_removed_before_m6(db, mongo_uri: str) -> None:
    live = "665f00000000000000000102"
    await _queue(db).enqueue_ingestion(live, {"faq": {"question": "con dung"}})
    await db.jobs.insert_one(_removed_before_m6(DOC))
    built = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    try:
        assert (await db.jobs.find_one({"documentId": DOC}))["payload"] == {"kind": "faq"}
        kept = await db.jobs.find_one({"documentId": live})
        assert kept["payload"] == {"faq": {"question": "con dung"}}
        assert await built.queue.scrub_canceled_payloads() == 0
    finally:
        await close_deps(built)


async def test_failed_scrub_does_not_stop_the_service(
    db, mongo_uri: str, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    async def broken(self) -> int:
        raise OperationFailure("secret host", code=13)

    monkeypatch.setattr(JobQueue, "scrub_canceled_payloads", broken)
    with caplog.at_level("INFO", logger="ai.deps"):
        built = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    await close_deps(built)
    [record] = [r for r in caplog.records if r.getMessage() == "canceled_faq_scrub_failed"]
    assert record.fields == {"code": 13}


async def _uses(db, index: str) -> int:
    cursor = await db.jobs.aggregate([{"$indexStats": {}}])
    return {raw["name"]: raw["accesses"]["ops"] async for raw in cursor}[index]


async def test_cancel_for_document_uses_index(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    await q.ensure_indexes()
    for index in range(20):
        await q.enqueue_ingestion(f"665f0000000000000001{index:04d}", {})
    before = await _uses(db, "jobs_document_status")
    await q.cancel_for_document("665f00000000000000010007")
    assert await _uses(db, "jobs_document_status") > before
    assert await db.jobs.count_documents({"error.code": "canceled"}) == 1


async def test_delete_for_submission_uses_index(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    for index in range(20):
        await q.enqueue_assessment(f"65f0c0ffee000000000b{index:04d}", {})
    before = await _uses(db, "jobs_submission")
    assert await q.delete_for_submission("65f0c0ffee000000000b0007") == 1
    assert await _uses(db, "jobs_submission") > before


async def test_active_document_ids_ignores_finished_jobs(db) -> None:
    q = _queue(db)
    await q.ensure_indexes()
    done, failed, removed, running, waiting = (f"665f0000000000000000020{n}" for n in range(5))
    for document_id in (done, failed, removed, running, waiting):
        await q.enqueue_ingestion(document_id, {})
    for finish in (
        lambda c: q.complete(c, {}),
        lambda c: q.fail(c, JobError("no_text_layer", "x"), retryable=False),
        lambda c: q.cancel_for_document(removed),
    ):
        claimed = await q.claim(types=TYPES)
        assert claimed is not None
        await finish(claimed)
    assert (await q.claim(types=TYPES)).job.document_id == running
    await q.enqueue_assessment(SUB, {})
    assert await q.active_document_ids() == {running, waiting}
