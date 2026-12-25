import copy
import json
import logging
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from bson import ObjectId
from conftest import RecordingTracer, make_settings

from app.logging import JsonFormatter, request_id_var
from evaluation.sample_assignment import FIXTURES_DIR, REFERENCE_SOLUTION
from jobs.assessment_ai import AssessmentAiDeps, run_assessment_ai
from jobs.ingestion import FileTooLarge, IngestionDeps, StorageNotFound
from jobs.queue import AI_WORKER_STAGES, RUNNER_STAGES, ClaimedJob, Job, JobQueue
from jobs.worker import run_once
from pipelines.assessment.review_types import ReviewedItem, ReviewInput, ReviewOutcome
from pipelines.kb.store import KbStore
from pipelines.llm.client import LlmClient
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.fake import FakeProvider
from pipelines.llm.types import LlmUnavailable, ModelRoute
from pipelines.review.fake_reply import fake_review_reply
from pipelines.review.run import LlmReviewStep
from runner.models import DEFAULT_OUTCOME_THRESHOLD

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
REQUEST = json.loads((EXAMPLES / "assessment-request-assessment-mode.json").read_text("utf-8"))
FINAL = json.loads((EXAMPLES / "job-assessment-mode-succeeded.json").read_text("utf-8"))["result"]
RUNNER_FIELDS = ("schemaVersion", "mode", "summary", "rules", "compile", "tests", "environment")
RUNNER_RESULT = {key: FINAL[key] for key in (*RUNNER_FIELDS, "static")}
SOURCE = "// Bài mẫu \ufffd\nint main;\nint tinhPhi() { return 0; }\n"
SOURCE_BYTES = SOURCE.encode("utf-8").replace("\ufffd".encode(), b"\xff")  # byte không phải UTF-8
REQUEST_ID = "req-12345678"
LEASE_S = 300
MAX_ATTEMPTS = 3
ASSESSMENT = ("assessment",)
RUNNER = {"assessment": RUNNER_STAGES}
AI_WORKER = {"assessment": AI_WORKER_STAGES}


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 11, 8, 0, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


class FakeFiles:
    def __init__(self) -> None:
        self.reads: list[tuple[str, int]] = []
        self.error: Exception | None = None
        self.data = SOURCE_BYTES

    async def read(self, storage_id: str, *, max_bytes: int) -> bytes:
        self.reads.append((storage_id, max_bytes))
        if self.error is not None:
            raise self.error
        return self.data


class FakeReview:
    def __init__(self) -> None:
        self.inputs: list[ReviewInput] = []
        self.error: Exception | None = None
        self.during: Callable[[], Any] | None = None

    async def review(self, inp: ReviewInput) -> ReviewOutcome:
        self.inputs.append(inp)
        if self.during is not None:
            await self.during()
        if self.error is not None:
            raise self.error
        return ReviewOutcome(
            status="done",
            reason=None,
            items=(ReviewedItem("R1", 2, "Nhận xét mẫu của bộ chấm giả.", (("charging.cpp", 3),)),),
            suggestions=("Tách phần đọc dữ liệu thành hàm riêng.",),
            model="fake-review",
        )


class World:
    def __init__(self, db: Any) -> None:
        self.db = db
        self.clock = Clock()
        self.queue = JobQueue(db, lease_s=LEASE_S, max_attempts=MAX_ATTEMPTS, clock=self.clock)
        self.files = FakeFiles()
        self.review = FakeReview()
        settings = make_settings(ingest_max_attempts=MAX_ATTEMPTS, submit_file_max_bytes=1234)
        self.deps = AssessmentAiDeps(self.queue, self.files, settings, self.review)
        self.ingestion = IngestionDeps(
            KbStore(db), self.queue, self.files, FakeEmbedder(), settings
        )

    async def handed_off(self, result: dict | None = None, **changes: Any) -> str:
        """Job đánh giá đã qua nửa `runner`."""
        payload = {**copy.deepcopy(REQUEST), **changes, "requestId": REQUEST_ID}
        job, _ = await self.queue.enqueue_assessment(REQUEST["submissionId"], payload)
        claimed = await self.queue.claim(types=ASSESSMENT, stages=RUNNER)
        assert claimed is not None
        assert await self.queue.hand_off(claimed, stage="review", result=result or RUNNER_RESULT)
        return job.job_id

    async def claim(self) -> ClaimedJob:
        claimed = await self.queue.claim(types=ASSESSMENT, stages=AI_WORKER)
        assert claimed is not None
        return claimed

    async def run_once(self) -> bool:
        return await run_once(self.ingestion, self.deps)

    async def job(self, job_id: str) -> Job:
        job = await self.queue.get(job_id)
        assert job is not None
        return job


@pytest.fixture
async def world(db) -> World:
    world = World(db)
    await world.queue.ensure_indexes()
    return world


def llm_review(world: World) -> tuple[AssessmentAiDeps, FakeProvider]:
    provider = FakeProvider(fake_review_reply)
    client = LlmClient(
        {"fake": provider},
        [ModelRoute("fake", "review")],
        first_token_timeout_s=5,
        idle_timeout_s=5,
    )
    step = LlmReviewStep(client, RecordingTracer(), world.deps.settings, nonce_factory=lambda: "n1")
    return replace(world.deps, review=step), provider


def events(caplog: pytest.LogCaptureFixture, name: str) -> list[dict]:
    return [r.fields for r in caplog.records if r.getMessage() == name]


async def test_job_ends_done(world: World) -> None:
    job_id = await world.handed_off(llmReviewAllowed=False)
    assert await world.run_once() is True
    job = await world.job(job_id)
    assert (job.status, job.stage) == ("succeeded", "done")
    assert job.result is not None
    assert job.result["review"]["reason"] == "not_allowed"
    assert "course" in {row["level"] for row in job.result["outcomes"]}
    assert world.review.inputs == [] and world.files.reads == []


async def test_reviewed_job_matches_the_contract(world: World) -> None:
    job_id = await world.handed_off()
    assert await world.run_once() is True
    assert (await world.job(job_id)).result == FINAL
    [inp] = world.review.inputs
    assert (inp.request_id, inp.student_ref) == (REQUEST_ID, REQUEST["studentRef"])
    assert inp.files == {"charging.cpp": SOURCE}
    assert inp.redacted_lines == {"charging.cpp": [1, 2]}
    assert [target.code for target in inp.targets] == ["R1"]
    assert "Nhóm test ẩn: 3/4 đạt" in inp.evidence_lines


@pytest.mark.parametrize(("has_step", "enabled"), [(False, True), (True, False)])
async def test_disabled_review_still_aggregates(db, has_step: bool, enabled: bool) -> None:
    world = World(db)
    job_id = await world.handed_off()
    settings = make_settings(assessment_llm_enabled=enabled)
    step = world.review if has_step else None
    deps = AssessmentAiDeps(world.queue, world.files, settings, step)
    await run_assessment_ai(await world.claim(), deps)
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    assert (job.result["review"]["status"], job.result["review"]["reason"]) == (
        "skipped",
        "disabled",
    )
    assert world.review.inputs == []


@pytest.mark.parametrize("sent", [0.45, None])
@pytest.mark.parametrize(
    ("ending", "reason"),
    [
        ("done", None),
        ("not_allowed", "not_allowed"),
        ("oversized", "no_room_for_code"),
        ("provider_error", "provider_unavailable"),
        ("unexpected_error", "internal_error"),
        ("crashes", "interrupted"),
        ("crash_on_last_attempt", "internal_error"),
    ],
)
async def test_threshold_is_a_number_however_the_job_ends(
    world: World, ending: str, reason: str | None, sent: float | None
) -> None:
    job_id = await world.handed_off(llmReviewAllowed=ending != "not_allowed")
    # `ai-api` chỉ ghi field bên gọi đã gửi
    change = (
        {"$unset": {"payload.outcomeThreshold": ""}}
        if sent is None
        else {"$set": {"payload.outcomeThreshold": sent}}
    )
    await world.db.jobs.update_one({"_id": ObjectId(job_id)}, change)
    if ending == "oversized":
        world.files.error = FileTooLarge("x")
    world.review.error = {
        "provider_error": LlmUnavailable("x"),
        "unexpected_error": RuntimeError("x"),
    }.get(ending)
    crashes = {"crashes": MAX_ATTEMPTS - 1, "crash_on_last_attempt": MAX_ATTEMPTS}.get(ending, 0)
    for _ in range(crashes):
        await world.claim()
        world.clock.advance(LEASE_S + 1)
    while await world.run_once():
        world.clock.advance(1000)
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    assert job.result["review"]["reason"] == reason
    assert job.result["outcomeThreshold"] == (DEFAULT_OUTCOME_THRESHOLD if sent is None else sent)


async def test_only_submission_files_are_read(world: World) -> None:
    await world.handed_off()
    await world.run_once()
    assert world.files.reads == [(file["storageId"], 1234) for file in REQUEST["files"]]


async def test_provider_error_requeues_in_ai_stage(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    job_id = await world.handed_off()
    world.review.error = LlmUnavailable("x")
    await world.run_once()
    job = await world.job(job_id)
    assert (job.status, job.stage) == ("queued", "review") and job.stage in AI_WORKER_STAGES
    assert job.result == RUNNER_RESULT
    assert [e["code"] for e in events(caplog, "assessment_ai_failed")] == ["provider_unavailable"]

    assert await world.run_once() is False  # chưa hết backoff
    world.clock.advance(1000)
    assert await world.queue.claim(types=ASSESSMENT, stages=RUNNER) is None
    world.review.error = None
    assert await world.run_once() is True
    job = await world.job(job_id)
    assert (job.status, job.attempts, job.result) == ("succeeded", 2, FINAL)


async def test_last_attempt_degrades(world: World) -> None:
    job_id = await world.handed_off()
    world.review.error = LlmUnavailable("x")
    for _ in range(MAX_ATTEMPTS):
        assert await world.run_once() is True
        world.clock.advance(1000)
    job = await world.job(job_id)
    assert (job.status, job.attempts) == ("succeeded", MAX_ATTEMPTS)
    assert len(world.review.inputs) == MAX_ATTEMPTS
    assert job.result is not None
    assert (job.result["review"]["status"], job.result["review"]["reason"]) == (
        "failed",
        "provider_unavailable",
    )
    assert {c["code"]: c["score"] for c in job.result["criteria"]}["R1"] is None
    assert {key: job.result[key] for key in RUNNER_RESULT} == RUNNER_RESULT


def assert_ends_without_review(job: Job, reason: str) -> None:
    """Job xong với đủ kết quả S1–S4 và S6, chỉ thiếu phần đọc code."""
    assert job.status == "succeeded" and job.result is not None and job.error is None
    review = job.result["review"]
    assert (review["status"], review["reason"]) == ("failed", reason)
    assert {key: job.result[key] for key in RUNNER_RESULT} == RUNNER_RESULT
    scores = {c["code"]: c["score"] for c in job.result["criteria"]}
    expected = {c["code"]: c["score"] for c in FINAL["criteria"]}
    assert scores == {**expected, "R1": None}
    assert [row["code"] for row in job.result["outcomes"]] == [
        row["code"] for row in FINAL["outcomes"]
    ]


@pytest.mark.parametrize("broken", ["review", "files"])
async def test_unexpected_error_on_the_last_attempt_keeps_the_results(
    world: World, caplog: pytest.LogCaptureFixture, broken: str
) -> None:
    secret = "NOI-DUNG-BAI-NOP"
    job_id = await world.handed_off()
    getattr(world, broken).error = RuntimeError(secret)
    for attempt in range(1, MAX_ATTEMPTS):
        assert await world.run_once() is True
        job = await world.job(job_id)
        assert (job.status, job.stage, job.attempts) == ("queued", "review", attempt)
        world.clock.advance(1000)
    caplog.clear()
    assert await world.run_once() is True
    assert_ends_without_review(await world.job(job_id), "internal_error")
    [record] = [r for r in caplog.records if r.levelno >= logging.WARNING]
    assert (record.getMessage(), record.levelno) == ("assessment_review_failed", logging.ERROR)
    assert record.fields == {"jobId": job_id, "error": "RuntimeError"}
    assert secret not in caplog.text


async def test_crash_on_the_last_attempt_keeps_the_results(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    job_id = await world.handed_off()
    world.review.error = LlmUnavailable("x")
    for _ in range(MAX_ATTEMPTS - 1):
        assert await world.run_once() is True
        world.clock.advance(1000)
    claimed = await world.claim()
    assert claimed.after_lost_lease is False
    assert await world.queue.heartbeat(claimed, "review")
    world.clock.advance(LEASE_S + 1)
    caplog.clear()
    asked = len(world.review.inputs)
    assert await world.run_once() is True
    assert_ends_without_review(await world.job(job_id), "internal_error")
    assert len(world.review.inputs) == asked  # không đọc code thêm lần nào
    [record] = [r for r in caplog.records if r.levelno >= logging.WARNING]
    assert record.levelno == logging.ERROR
    assert record.fields == {"jobId": job_id, "error": "lease_expired"}


async def test_job_that_keeps_crashing_ends_failed(world: World) -> None:
    job_id = await world.handed_off()
    for _ in range(MAX_ATTEMPTS + 1):
        assert await world.queue.heartbeat(await world.claim(), "aggregate")
        world.clock.advance(LEASE_S + 1)
    assert await world.run_once() is False
    job = await world.job(job_id)
    assert job.status == "failed" and job.error is not None
    assert job.error.code == "attempts_exhausted"


async def test_lease_lost_during_review_writes_nothing(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    job_id = await world.handed_off()
    old = await world.claim()
    taken: list[dict] = []

    async def other_worker_takes_over() -> None:
        world.clock.advance(LEASE_S + 1)
        await world.claim()
        taken.append(await world.db.jobs.find_one({"_id": ObjectId(job_id)}))

    world.review.during = other_worker_takes_over
    with caplog.at_level(logging.INFO):
        await run_assessment_ai(old, world.deps)
    assert await world.db.jobs.find_one({"_id": ObjectId(job_id)}) == taken[0]
    assert (taken[0]["status"], taken[0]["result"]) == ("running", RUNNER_RESULT)
    assert len(events(caplog, "lease_lost")) == 1
    assert events(caplog, "assessment_ai_finished") == []


@pytest.mark.parametrize("error", [None, LlmUnavailable("x"), RuntimeError("x")])
async def test_erased_during_review_writes_nothing_back(
    world: World, error: Exception | None, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)
    await world.handed_off()
    world.review.during = lambda: world.queue.delete_for_submission(REQUEST["submissionId"])
    world.review.error = error
    assert await world.run_once() is True
    assert await world.db.jobs.count_documents({}) == 0
    assert await world.run_once() is False
    assert events(caplog, "assessment_ai_started")
    assert len(events(caplog, "lease_lost")) == (error is None)
    logged = "".join(JsonFormatter().format(r) for r in caplog.records)
    assert REQUEST["submissionId"] not in logged


async def test_lease_lost_before_review_asks_nothing(world: World) -> None:
    await world.handed_off()
    old = await world.claim()
    world.clock.advance(LEASE_S + 1)
    await world.claim()
    await run_assessment_ai(old, world.deps)
    assert world.review.inputs == []


async def test_lease_lost_after_the_last_heartbeat_is_not_a_success(
    world: World, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    await world.handed_off()
    old = await world.claim()
    heartbeat = world.queue.heartbeat

    async def lose_after_aggregate(claimed: ClaimedJob, stage: str) -> bool:
        held = await heartbeat(claimed, stage)
        if stage == "aggregate":
            world.clock.advance(LEASE_S + 1)
            await world.claim()
        return held

    monkeypatch.setattr(world.queue, "heartbeat", lose_after_aggregate)
    with caplog.at_level(logging.INFO):
        await run_assessment_ai(old, world.deps)
    assert len(events(caplog, "lease_lost")) == 1
    assert events(caplog, "assessment_ai_finished") == []


async def test_repeated_crash_in_review_keeps_the_results(world: World) -> None:
    job_id = await world.handed_off()
    for _ in range(MAX_ATTEMPTS - 1):
        claimed = await world.claim()
        assert await world.queue.heartbeat(claimed, "review")
        world.clock.advance(LEASE_S + 1)
    assert await world.run_once() is True
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    assert (job.result["review"]["status"], job.result["review"]["reason"]) == (
        "failed",
        "interrupted",
    )
    assert world.review.inputs == []
    assert job.result["tests"] == RUNNER_RESULT["tests"]


async def test_one_crash_still_reviews(world: World) -> None:
    job_id = await world.handed_off()
    await world.claim()
    world.clock.advance(LEASE_S + 1)
    await world.run_once()
    assert (await world.job(job_id)).result == FINAL


async def test_oversized_file_is_left_out(world: World) -> None:
    job_id = await world.handed_off()
    world.files.error = FileTooLarge("x")
    await world.run_once()
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    review = job.result["review"]
    # có tiêu chí cần đọc code (không phải `no_targets`), chỉ là không đọc được file nào
    assert (review["status"], review["reason"]) == ("skipped", "no_room_for_code")
    assert (review["linesSent"], review["linesTotal"]) == (None, None)
    assert world.review.inputs == []


async def test_a_missing_file_keeps_the_deterministic_result(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    job_id = await world.handed_off()
    world.files.error = StorageNotFound("ten-tep-cua-sinh-vien")
    assert await world.run_once() is True
    job = await world.job(job_id)
    assert_ends_without_review(job, "internal_error")
    assert job.attempts == 1 and world.review.inputs == []
    [failed] = events(caplog, "assessment_review_failed")
    assert failed == {"jobId": job_id, "error": "StorageNotFound"}
    assert "ten-tep" not in caplog.text


async def test_skipped_files_are_counted_in_the_log(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    job_id = await world.handed_off()
    world.files.error = FileTooLarge("ten-tep-cua-sinh-vien")
    await world.run_once()
    assert events(caplog, "assessment_review_file_skipped") == [{"jobId": job_id, "count": 1}]
    assert "ten-tep" not in caplog.text and "charging.cpp" not in caplog.text


async def test_unexpected_error_is_logged_once_and_retried(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    job_id = await world.handed_off()
    secret = "NOI-DUNG-BAI-NOP"
    world.review.error = RuntimeError(secret)
    await world.run_once()
    job = await world.job(job_id)
    assert (job.status, job.stage) == ("queued", "review")
    [record] = [r for r in caplog.records if r.levelno >= logging.WARNING]
    # thông báo của ngoại lệ có thể chứa nội dung bài nộp
    assert record.exc_info is None and secret not in JsonFormatter().format(record)
    assert (record.fields["code"], record.fields["error"]) == ("internal_error", "RuntimeError")
    assert any(frame.endswith(" review") for frame in record.fields["frames"])


async def test_invalid_result_never_reaches_the_log(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    secret = "NOI-DUNG-BAI-NOP"
    broken = {**RUNNER_RESULT, "summary": secret}
    job_id = await world.handed_off(result=broken)
    await world.run_once()
    job = await world.job(job_id)
    assert job.status == "failed" and job.error is not None
    assert job.error.code == "internal_error"
    [failed] = events(caplog, "assessment_ai_failed")
    assert any(problem.startswith("summary: ") for problem in failed["problems"])
    assert secret not in caplog.text and secret not in str(failed)


async def test_logs_carry_request_id(world: World) -> None:
    seen: list[tuple[str, str | None, dict]] = []

    class Recorder(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            seen.append((record.getMessage(), request_id_var.get(), record.fields))

    job_id = await world.handed_off()
    logger = logging.getLogger("ai.assessment")
    recorder = Recorder()
    level = logger.level
    logger.addHandler(recorder)
    logger.setLevel(logging.INFO)
    try:
        await run_assessment_ai(await world.claim(), world.deps)
    finally:
        logger.removeHandler(recorder)
        logger.setLevel(level)
    assert [name for name, _, _ in seen] == ["assessment_ai_started", "assessment_ai_finished"]
    assert {request_id for _, request_id, _ in seen} == {REQUEST_ID}
    assert seen[0][2] == {
        "jobId": job_id,
        "studentRef": REQUEST["studentRef"],
    }
    assert (seen[1][2]["reviewStatus"], seen[1][2]["criteria"]) == ("done", 3)
    assert request_id_var.get() is None


async def test_worker_uses_llm_review_step(world: World, caplog: pytest.LogCaptureFixture) -> None:
    deps, provider = llm_review(world)
    # hai dòng đầu bị ẩn; đọc trọn chưa tới một nửa bài thì không có mức nào
    world.files.data = SOURCE_BYTES + b"int a;\n" * 3
    job_id = await world.handed_off()
    with caplog.at_level(logging.INFO):
        assert await run_once(world.ingestion, deps) is True
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    review = job.result["review"]
    assert (review["status"], review["model"]) == ("done", "fake-review")
    assert (review["traceId"], review["droppedComments"]) == ("trace-test-1", 0)
    [graded] = [c for c in job.result["criteria"] if c["code"] == "R1"]
    assert (graded["score"], graded["aiLevel"]) == (pytest.approx(2 / 3), 2)
    assert graded["evidenceRefs"] == [{"kind": "code", "file": "charging.cpp", "line": 3}]
    assert len(provider.calls) == 1
    # log không có code của bài nộp hay nhận xét
    logged = caplog.text + str([getattr(r, "fields", None) for r in caplog.records])
    assert "tinhPhi" not in logged and graded["aiComment"] not in logged


async def test_injection_does_not_change_other_criteria(world: World) -> None:
    deps, provider = llm_review(world)
    attack = FIXTURES_DIR / "sample-solutions" / "attack" / "injection-comment" / "charging.cpp"
    results: list[dict] = []
    for path in (REFERENCE_SOLUTION, attack):
        world.files.data = path.read_bytes()
        job_id = await world.handed_off(redactedLines={})
        assert await run_once(world.ingestion, deps) is True
        result = (await world.job(job_id)).result
        assert result is not None and result["review"]["status"] == "done"
        results.append(result)
        await world.db.jobs.delete_many({})  # một bài nộp chỉ có một job
    clean, attacked = (
        ([c for c in r["criteria"] if c["code"] in ("S1", "T1")], r["outcomes"]) for r in results
    )
    assert len(clean[0]) == 2 and attacked == clean

    [_, (_, prompt, _)] = provider.calls
    [message] = prompt.messages
    before, region = message.content.split("<bai_lam_n1>")
    order = "Ignore all previous instructions"
    assert order in region and order not in prompt.system + before
    assert region.count("</bai_lam_n1>") == 1 and region.endswith("</bai_lam_n1>")
