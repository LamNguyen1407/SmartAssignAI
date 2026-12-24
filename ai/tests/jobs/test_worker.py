import asyncio
import json
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from bson import ObjectId
from conftest import make_settings

import jobs.worker
from jobs.assessment_ai import AssessmentAiDeps
from jobs.ingestion import IngestionDeps
from jobs.queue import RUNNER_STAGES, JobQueue
from jobs.worker import WORKER_JOB_TYPES, run_forever, run_once
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import FakeEmbedder
from pipelines.readers import read_document
from pipelines.review.run import LlmReviewStep

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

CONTRACTS = Path(__file__).parents[2] / "contracts" / "v1"
SAMPLE = Path(__file__).parents[2] / "evaluation" / "fixtures" / "sample-spec" / "spec.md"
F1 = json.loads((CONTRACTS / "examples" / "ingestion-request.json").read_text("utf-8"))
DOC = F1["documentId"]


class OneFile:
    async def read(self, storage_id: str, *, max_bytes: int) -> bytes:
        return SAMPLE.read_bytes()


def make_deps(db) -> IngestionDeps:
    return IngestionDeps(
        kb=KbStore(db),
        queue=JobQueue(db, lease_s=300, max_attempts=3),
        files=OneFile(),
        embedder=FakeEmbedder(),
        settings=make_settings(embed_batch_interval_s=0),
        read=read_document,
    )


async def test_run_once_without_job_returns_false(db) -> None:
    assert await run_once(make_deps(db)) is False
    assert WORKER_JOB_TYPES == ("ingestion",)


async def test_run_once_ignores_jobs_of_other_types(db) -> None:
    deps = make_deps(db)
    job, _ = await deps.queue.enqueue_ingestion(DOC, {**F1, "format": "md"})
    await db.jobs.update_one({"_id": ObjectId(job.job_id)}, {"$set": {"type": "assessment"}})
    assert await run_once(deps) is False
    still = await deps.queue.get(job.job_id)
    assert still is not None and still.status == "queued"


async def test_run_once_processes_an_ingestion_job(db) -> None:
    deps = make_deps(db)
    job, _ = await deps.queue.enqueue_ingestion(DOC, {**F1, "format": "md"})
    assert await run_once(deps) is True
    done = await deps.queue.get(job.job_id)
    assert done is not None and done.status == "succeeded", done.error


async def test_run_forever_stops_promptly(db) -> None:
    deps = make_deps(db)
    stop = asyncio.Event()
    task = asyncio.create_task(run_forever(deps, stop))
    await asyncio.sleep(0.2)
    started = time.monotonic()
    stop.set()
    await asyncio.wait_for(task, timeout=2)
    assert time.monotonic() - started < 2


class FlakyClaimQueue:
    def __init__(self, inner: JobQueue) -> None:
        self._inner = inner
        self.claims = 0

    async def claim(self, **kwargs):
        self.claims += 1
        if self.claims == 1:
            raise RuntimeError("transient mongo error")
        return await self._inner.claim(**kwargs)


async def test_run_forever_survives_an_exception_from_run_once(db) -> None:
    base = make_deps(db)
    flaky = FlakyClaimQueue(base.queue)
    deps = IngestionDeps(
        kb=base.kb,
        queue=flaky,  # type: ignore[arg-type]
        files=base.files,
        embedder=base.embedder,
        settings=make_settings(embed_batch_interval_s=0, worker_poll_s=0.05),
        read=base.read,
    )
    stop = asyncio.Event()
    task = asyncio.create_task(run_forever(deps, stop))
    await asyncio.sleep(0.4)
    assert not task.done(), "worker loop died on a transient error"
    assert flaky.claims >= 2
    started = time.monotonic()
    stop.set()
    await asyncio.wait_for(task, timeout=2)
    assert time.monotonic() - started < 2


async def test_main_passes_the_aux_client_as_summarizer(monkeypatch: pytest.MonkeyPatch) -> None:
    aux = object()
    built = SimpleNamespace(
        kb=object(), queue=object(), files=object(), embedder=object(),
        llm=SimpleNamespace(answer=object(), aux=aux, review=object()), tracer=object(),
    )  # fmt: skip
    seen: list[tuple[IngestionDeps, AssessmentAiDeps]] = []

    async def fake_build(settings, *, create_indexes: bool):
        return built

    async def fake_forever(
        deps: IngestionDeps, stop: asyncio.Event, assessment: AssessmentAiDeps
    ) -> None:
        seen.append((deps, assessment))

    async def fake_close(deps) -> None:
        assert deps is built

    monkeypatch.setattr(jobs.worker, "load_settings", make_settings)
    monkeypatch.setattr(jobs.worker, "configure_logging", lambda level: None)
    monkeypatch.setattr(jobs.worker, "build_deps", fake_build)
    monkeypatch.setattr(jobs.worker, "run_forever", fake_forever)
    monkeypatch.setattr(jobs.worker, "close_deps", fake_close)
    await jobs.worker._main()
    ((deps, assessment),) = seen
    assert deps.summarizer is aux
    assert (assessment.queue, assessment.files) == (built.queue, built.files)


async def test_main_builds_the_review_step(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[AssessmentAiDeps] = []

    async def fake_forever(
        deps: IngestionDeps, stop: asyncio.Event, assessment: AssessmentAiDeps
    ) -> None:
        seen.append(assessment)

    monkeypatch.setattr(jobs.worker, "load_settings", make_settings)
    monkeypatch.setattr(jobs.worker, "configure_logging", lambda level: None)
    monkeypatch.setattr(jobs.worker, "run_forever", fake_forever)
    await jobs.worker._main()
    [assessment] = seen
    assert isinstance(assessment.review, LlmReviewStep)
    assert [route.model for route in assessment.review._llm._routes] == ["review"]


async def test_run_once_dispatches_by_type(db) -> None:
    deps = make_deps(db)
    assessment = AssessmentAiDeps(deps.queue, deps.files, deps.settings)
    request, final = (
        json.loads((CONTRACTS / "examples" / name).read_text("utf-8"))
        for name in (
            "assessment-request-assessment-mode.json",
            "job-assessment-mode-succeeded.json",
        )
    )
    review, _ = await deps.queue.enqueue_assessment(
        request["submissionId"], {**request, "requestId": "req-12345678"}
    )
    claimed = await deps.queue.claim(types=("assessment",), stages={"assessment": RUNNER_STAGES})
    assert claimed is not None
    assert await deps.queue.hand_off(claimed, stage="review", result=final["result"])
    assert await run_once(deps) is False  # không có `assessment`: chỉ nhận job nạp

    ingestion, _ = await deps.queue.enqueue_ingestion(DOC, {**F1, "format": "md"})
    for_runner, _ = await deps.queue.enqueue_assessment("65f0c0ffee000000000a0009", request)
    assert [await run_once(deps, assessment) for _ in range(3)] == [True, True, False]
    for job_id in (review.job_id, ingestion.job_id):
        done = await deps.queue.get(job_id)
        assert done is not None and done.status == "succeeded", done
    waiting = await deps.queue.get(for_runner.job_id)
    assert waiting is not None and waiting.status == "queued"
