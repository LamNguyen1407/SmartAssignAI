"""Hàng đợi job trên MongoDB (collection `jobs`): idempotent, có lease, nhận job nguyên tử."""

import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from bson import ObjectId
from pymongo import ASCENDING, ReturnDocument
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

JOB_STATUSES = ("queued", "running", "succeeded", "failed")
INGESTION_STAGES = ("queued", "reading", "chunking", "embedding", "storing", "comparing", "done")
# Một job đánh giá qua hai tiến trình: `runner` làm tới `static` rồi `hand_off` cho `ai-worker`.
RUNNER_STAGES = ("queued", "rules", "compile", "tests", "static")
AI_WORKER_STAGES = ("review", "aggregate")
ASSESSMENT_STAGES = (*RUNNER_STAGES, *AI_WORKER_STAGES, "done")
BACKOFF_S = 30


@dataclass(frozen=True)
class JobError:
    code: str
    message: str


@dataclass(frozen=True)
class Job:
    job_id: str
    type: str
    status: str
    stage: str
    attempts: int
    document_id: str | None
    payload: dict
    result: dict | None
    error: JobError | None
    created_at: datetime
    updated_at: datetime
    submission_id: str | None = None


@dataclass(frozen=True)
class ClaimedJob:
    job: Job
    lease_token: str
    # lần nhận trước hết lease khi đang chạy (tiến trình chết giữa chừng), không phải nhận từ hàng
    after_lost_lease: bool = False


@dataclass(frozen=True)
class JobCount:
    type: str
    status: str
    count: int
    oldest_created_at: datetime


class JobErased(Exception):
    """Job trùng khoá vừa bị xoá theo yêu cầu xoá dữ liệu: không tạo lại từ yêu cầu đang bay."""


def idempotency_key(job_type: str, subject_id: str, rev: str | None = None) -> str:
    key = f"{job_type}:{subject_id}"
    return f"{key}:{rev}" if rev else key


def _claimable(
    types: Sequence[str],
    stages: Mapping[str, Sequence[str]] | None,
    states: Sequence[dict[str, Any]],
) -> dict[str, Any]:
    """Job thuộc loại và stage của bên gọi, đang ở một trong `states`.

    Loại có trong `stages` thì chỉ lấy các stage đó. Một `$or` phẳng để mỗi nhánh dùng được index
    (type, status, availableAt); hai `$or` lồng nhau thì mỗi lần hỏi đọc mọi job đã xong.
    """
    stages = stages or {}
    conditions: list[dict[str, Any]] = [{"type": {"$in": [t for t in types if t not in stages]}}]
    conditions += [
        {"type": t, "stage": {"$in": list(stages[t])}} for t in dict.fromkeys(types) if t in stages
    ]
    return {"$or": [{**condition, **state} for condition in conditions for state in states]}


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _to_job(raw: dict[str, Any]) -> Job:
    err = raw.get("error")
    return Job(
        job_id=str(raw["_id"]),
        type=raw["type"],
        status=raw["status"],
        stage=raw["stage"],
        attempts=raw["attempts"],
        document_id=raw.get("documentId"),
        payload=raw.get("payload") or {},
        result=raw.get("result"),
        error=JobError(err["code"], err["message"]) if err else None,
        created_at=raw["createdAt"],
        updated_at=raw["updatedAt"],
        submission_id=raw.get("submissionId"),
    )


class JobQueue:
    def __init__(
        self,
        db: AsyncDatabase,
        *,
        lease_s: int,
        max_attempts: int,
        clock: Callable[[], datetime] = _utc_now,
    ) -> None:
        self._jobs = db["jobs"]
        self._lease = timedelta(seconds=lease_s)
        self._max_attempts = max_attempts
        self._clock = clock

    async def ensure_indexes(self) -> None:
        await self._jobs.create_index("idempotencyKey", unique=True)
        await self._jobs.create_index([("type", 1), ("status", 1), ("availableAt", 1)])
        # cho `cancel_for_document` và `delete_for_submission`
        await self._jobs.create_index(
            [("documentId", 1), ("status", 1)],
            name="jobs_document_status",
            partialFilterExpression={"documentId": {"$exists": True}},
        )
        await self._jobs.create_index(
            "submissionId",
            name="jobs_submission",
            partialFilterExpression={"submissionId": {"$exists": True}},
        )

    async def enqueue_ingestion(self, document_id: str, payload: dict) -> tuple[Job, bool]:
        return await self._enqueue("ingestion", "documentId", document_id, payload)

    async def enqueue_assessment(self, submission_id: str, payload: dict) -> tuple[Job, bool]:
        return await self._enqueue("assessment", "submissionId", submission_id, payload)

    async def _enqueue(
        self, job_type: str, subject_field: str, subject_id: str, payload: dict
    ) -> tuple[Job, bool]:
        now = self._clock()
        key = idempotency_key(job_type, subject_id)
        doc = {
            "idempotencyKey": key,
            "type": job_type,
            "status": "queued",
            "stage": "queued",
            "attempts": 0,
            subject_field: subject_id,
            "payload": payload,
            "result": None,
            "error": None,
            "availableAt": now,
            "createdAt": now,
            "updatedAt": now,
        }
        try:
            res = await self._jobs.insert_one(doc)
        except DuplicateKeyError:
            pass
        else:
            return _to_job({**doc, "_id": res.inserted_id}), True
        requeued = await self._jobs.find_one_and_update(
            {"idempotencyKey": key, "status": "failed", "error.code": {"$ne": "canceled"}},
            {
                "$set": {
                    "status": "queued",
                    "stage": "queued",
                    "attempts": 0,
                    "result": None,
                    "error": None,
                    "payload": payload,
                    "availableAt": now,
                    "updatedAt": now,
                },
                "$unset": {"leaseToken": "", "lockedUntil": ""},
            },
            return_document=ReturnDocument.AFTER,
        )
        if requeued is not None:
            return _to_job(requeued), False
        existing = await self._jobs.find_one({"idempotencyKey": key})
        if existing is None:  # `delete_for_submission` chen vào sau khi khoá báo trùng
            raise JobErased("job was erased while being enqueued")
        return _to_job(existing), False

    async def claim(
        self, *, types: Sequence[str], stages: Mapping[str, Sequence[str]] | None = None
    ) -> ClaimedJob | None:
        if not types:
            raise ValueError("types must not be empty")
        now = self._clock()
        # job hết lease mà đã chạm trần số lần thử: đánh failed, không trao cho ai. Nửa `ai-worker` của
        # job đánh giá được nhận thêm đúng một lần để ghi kết quả S1–S4 đã có (bên nhận bỏ qua S5).
        await self._jobs.update_many(
            _claimable(
                types,
                stages,
                [
                    {
                        "status": "running",
                        "lockedUntil": {"$lt": now},
                        "attempts": {"$gte": self._max_attempts},
                        "$nor": [
                            {
                                "stage": {"$in": list(AI_WORKER_STAGES)},
                                "attempts": self._max_attempts,
                            }
                        ],
                    }
                ],
            ),
            {
                "$set": {
                    "status": "failed",
                    "error": {
                        "code": "attempts_exhausted",
                        "message": "Hết số lần thử",
                    },
                    "updatedAt": now,
                },
                "$unset": {"leaseToken": "", "lockedUntil": ""},
            },
        )
        token = uuid.uuid4().hex
        lease = {
            "status": "running",
            "leaseToken": token,
            "lockedUntil": now + self._lease,
            "updatedAt": now,
        }
        raw = await self._jobs.find_one_and_update(
            _claimable(
                types,
                stages,
                [
                    {"status": "queued", "availableAt": {"$lte": now}},
                    {"status": "running", "lockedUntil": {"$lt": now}},
                ],
            ),
            {"$set": lease, "$inc": {"attempts": 1}},
            sort=[("availableAt", ASCENDING)],
            # bản trước khi sửa cho biết job đến từ hàng đợi hay từ một lease đã hết
            return_document=ReturnDocument.BEFORE,
        )
        if raw is None:
            return None
        return ClaimedJob(
            job=_to_job({**raw, **lease, "attempts": raw["attempts"] + 1}),
            lease_token=token,
            after_lost_lease=raw["status"] == "running",
        )

    def _held(self, claimed: ClaimedJob) -> dict[str, Any]:
        return {
            "_id": ObjectId(claimed.job.job_id),
            "leaseToken": claimed.lease_token,
            "status": "running",
        }

    async def heartbeat(self, claimed: ClaimedJob, stage: str) -> bool:
        now = self._clock()
        res = await self._jobs.update_one(
            self._held(claimed),
            {"$set": {"stage": stage, "lockedUntil": now + self._lease, "updatedAt": now}},
        )
        return res.matched_count == 1

    async def complete(self, claimed: ClaimedJob, result: dict) -> bool:
        res = await self._jobs.update_one(
            self._held(claimed),
            {
                "$set": {
                    "status": "succeeded",
                    "stage": "done",
                    "result": result,
                    "updatedAt": self._clock(),
                },
                "$unset": {"leaseToken": "", "lockedUntil": ""},
            },
        )
        return res.matched_count == 1

    async def hand_off(self, claimed: ClaimedJob, *, stage: str, result: dict) -> bool:
        """Trả job về hàng đợi ở `stage` cho tiến trình khác; đếm lại số lần thử từ đầu."""
        now = self._clock()
        res = await self._jobs.update_one(
            self._held(claimed),
            {
                "$set": {
                    "status": "queued",
                    "stage": stage,
                    "result": result,
                    "attempts": 0,
                    "availableAt": now,
                    "updatedAt": now,
                },
                "$unset": {"leaseToken": "", "lockedUntil": ""},
            },
        )
        return res.matched_count == 1

    async def fail(
        self,
        claimed: ClaimedJob,
        error: JobError,
        *,
        retryable: bool,
        requeue_stage: str = "queued",
    ) -> None:
        now = self._clock()
        attempts = claimed.job.attempts
        if retryable and attempts < self._max_attempts:
            update: dict[str, Any] = {
                "$set": {
                    "status": "queued",
                    "stage": requeue_stage,
                    "availableAt": now + timedelta(seconds=BACKOFF_S * attempts),
                    "updatedAt": now,
                },
                "$unset": {"leaseToken": "", "lockedUntil": ""},
            }
        else:
            if retryable:
                error = JobError("attempts_exhausted", "Hết số lần thử")
            update = {
                "$set": {
                    "status": "failed",
                    "error": {"code": error.code, "message": error.message},
                    "updatedAt": now,
                },
                "$unset": {"leaseToken": "", "lockedUntil": ""},
            }
        await self._jobs.update_one(self._held(claimed), update)

    async def get(self, job_id: str) -> Job | None:
        if not ObjectId.is_valid(job_id):
            return None
        raw = await self._jobs.find_one({"_id": ObjectId(job_id)})
        return _to_job(raw) if raw else None

    async def query(self, job_ids: Sequence[str]) -> list[Job]:
        ids = [ObjectId(i) for i in job_ids if ObjectId.is_valid(i)]
        if not ids:
            return []
        return [_to_job(raw) async for raw in self._jobs.find({"_id": {"$in": ids}})]

    async def stats(self) -> list[JobCount]:
        cursor = await self._jobs.aggregate(
            [
                # job của tài liệu đã xoá không phải là lần nạp hỏng
                {"$match": {"error.code": {"$ne": "canceled"}}},
                {
                    "$group": {
                        "_id": {"type": "$type", "status": "$status"},
                        "count": {"$sum": 1},
                        "oldest": {"$min": "$createdAt"},
                    }
                },
                {"$sort": {"_id.type": 1, "_id.status": 1}},
            ]
        )
        return [
            JobCount(raw["_id"]["type"], raw["_id"]["status"], raw["count"], raw["oldest"])
            async for raw in cursor
        ]

    async def active_document_ids(self) -> set[str]:
        """Tài liệu đang chờ nạp hoặc đang nạp."""
        flt = {"type": "ingestion", "status": {"$in": ["queued", "running"]}}
        return set(await self._jobs.distinct("documentId", flt))

    async def delete_for_submission(self, submission_id: str) -> int:
        """Xoá hẳn job đánh giá của bài ở mọi trạng thái (C18).

        Tiến trình đang giữ job thấy mọi lần ghi sau đó trả `False` (`_held`) và tự thoát.
        """
        res = await self._jobs.delete_many({"type": "assessment", "submissionId": submission_id})
        return res.deleted_count

    async def scrub_canceled_payloads(self) -> int:
        """Bỏ câu hỏi và câu trả lời khỏi job của FAQ đã gỡ trước khi `cancel_for_document` tự làm."""
        res = await self._jobs.update_many(
            {"error.code": "canceled", "payload.faq": {"$exists": True}},
            {"$unset": {"payload.faq": ""}},
        )
        return res.modified_count

    async def cancel_for_document(self, document_id: str) -> None:
        """Huỷ vĩnh viễn: job đã huỷ giữ khoá idempotent nên lần nạp tới muộn không chạy (K16)."""
        now = self._clock()
        error = {"code": "canceled", "message": "Tài liệu đã bị xoá"}
        key = idempotency_key("ingestion", document_id)
        placeholder = {
            "type": "ingestion",
            "status": "failed",
            "stage": "queued",
            "attempts": 0,
            "documentId": document_id,
            "payload": {},
            "result": None,
            "error": error,
            "availableAt": now,
            "createdAt": now,
            "updatedAt": now,
        }
        # giữ khoá trước, huỷ sau: enqueue chen vào trước thì bị huỷ, chen vào sau thì trùng khoá
        try:
            await self._jobs.update_one(
                {"idempotencyKey": key}, {"$setOnInsert": placeholder}, upsert=True
            )
        except DuplicateKeyError:
            pass  # enqueue vừa tạo job: bước dưới huỷ nó
        await self._jobs.update_many(
            {
                "documentId": document_id,
                "$or": [
                    {"status": {"$in": ["queued", "running", "succeeded"]}},
                    {"status": "failed", "error.code": {"$ne": "canceled"}},
                    {"payload.faq": {"$exists": True}},
                ],
            },
            {
                "$set": {"status": "failed", "result": None, "error": error, "updatedAt": now},
                # dấu gỡ chỉ cần khoá, không cần chữ của mục FAQ
                "$unset": {"leaseToken": "", "lockedUntil": "", "payload.faq": ""},
            },
        )
