import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from bson import ObjectId
from conftest import make_settings
from gridfs import AsyncGridFSBucket

from evaluation.coverage import measure_coverage
from jobs.ingestion import (
    FileTooLarge,
    GridFsFileSource,
    IngestionDeps,
    StorageNotFound,
    run_ingestion,
)
from jobs.queue import JobQueue
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.errors import ProviderError
from pipelines.readers import Unit, read_document, read_document_isolated
from pipelines.readers.markdown import split_markdown

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

SAMPLE = Path(__file__).resolve().parents[2] / "evaluation" / "fixtures" / "sample-spec"
THRESHOLDS = json.loads(
    (Path(__file__).parents[1] / "readers" / "coverage_thresholds.json").read_text("utf-8")
)
DOC = "665f00000000000000000101"
STORAGE = "665f00000000000000000401"
TYPES = ("ingestion",)


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 11, 8, 0, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


class MemoryFiles:
    def __init__(self, files: dict[str, bytes] | None = None) -> None:
        self.files = files or {}
        self.body_reads = 0

    async def read(self, storage_id: str, *, max_bytes: int) -> bytes:
        if storage_id not in self.files:
            raise StorageNotFound(storage_id)
        if len(self.files[storage_id]) > max_bytes:
            raise FileTooLarge(storage_id)
        self.body_reads += 1
        return self.files[storage_id]


def payload(fmt: str = "md", **overrides: object) -> dict:
    return {
        "kind": "spec",
        "documentId": DOC,
        "assignmentId": "665f00000000000000000201",
        "courseId": "665f00000000000000000301",
        "storageId": STORAGE,
        "version": 3,
        "format": fmt,
        "filename": f"spec.{fmt}",
        "language": "vi",
        "context": {"courseName": "KTLT", "assignmentTitle": "Trạm sạc"},
        **overrides,
    }


class Harness:
    def __init__(self, db, **setting_overrides: object) -> None:
        self.db = db
        self.clock = Clock()
        self.settings = make_settings(
            embed_batch_size=2, embed_batch_interval_s=0, **setting_overrides
        )
        self.queue = JobQueue(db, lease_s=300, max_attempts=3, clock=self.clock)
        self.kb = KbStore(db)
        self.files = MemoryFiles({STORAGE: (SAMPLE / "spec.md").read_bytes()})
        self.embedder = FakeEmbedder()

    def deps(self, **overrides: object) -> IngestionDeps:
        base = {
            "kb": self.kb,
            "queue": self.queue,
            "files": self.files,
            "embedder": self.embedder,
            "settings": self.settings,
            "read": read_document,
        }
        return IngestionDeps(**{**base, **overrides})

    async def run(self, body: dict | None = None, **overrides: object):
        job, _ = await self.queue.enqueue_ingestion(DOC, body or payload())
        claimed = await self.queue.claim(types=TYPES)
        assert claimed is not None
        await run_ingestion(claimed, self.deps(**overrides))
        done = await self.queue.get(job.job_id)
        assert done is not None
        return done

    async def requeue(self, job_id: str) -> None:
        await self.db.jobs.update_one(
            {"_id": ObjectId(job_id)},
            {
                "$set": {
                    "status": "queued",
                    "attempts": 0,
                    "availableAt": self.clock.now,
                    "error": None,
                }
            },
        )

    async def run_again(self, job_id: str, **overrides: object):
        await self.requeue(job_id)
        claimed = await self.queue.claim(types=TYPES)
        assert claimed is not None
        await run_ingestion(claimed, self.deps(**overrides))
        done = await self.queue.get(job_id)
        assert done is not None
        return done


async def test_ingests_sample_markdown(db) -> None:
    h = Harness(db)
    job = await h.run()
    assert job.status == "succeeded", job.error
    result = job.result
    assert result is not None
    units = split_markdown((SAMPLE / "spec.md").read_text("utf-8")).units
    assert result["unitCount"] == len(units)
    assert result["specTokens"] > 0
    assert "normalizePlate" in result["suggestions"]["protectedIdentifiers"]
    assert result["suggestions"]["outcomes"][0]["code"] == "CĐR1"
    pages = await h.kb.load_active_pages(DOC)
    assert [p.ref for p in pages] == [u.ref for u in units]
    doc = await h.kb.get_document(DOC)
    assert doc is not None and doc.version == 3

    chunks = [c async for c in db.kbchunks.find({"documentId": DOC})]
    assert len(chunks) == result["chunkCount"]
    keys = {
        "documentId", "assignmentId", "courseId", "kind", "version", "ref", "page",
        "sectionPath", "text", "contextNote", "embedding", "embeddingModel", "ingestRunId",
    }  # fmt: skip
    for c in chunks:
        assert keys <= set(c)
        assert c["assignmentId"] == "665f00000000000000000201"
        assert c["courseId"] == "665f00000000000000000301"
        assert c["version"] == 3 and c["kind"] == "spec"
        assert len(c["embedding"]) == 768
        assert c["embeddingModel"] == FakeEmbedder().model
        assert c["ingestRunId"] == result["ingestRunId"]
        assert c["contextNote"].startswith("KTLT · Trạm sạc · phiên bản 3 · ")
    by_ref = {c["ref"]: c for c in chunks}
    assert by_ref["s7"]["sectionNo"] == "3.1"
    first_outcomes = next(c for c in chunks if c["sectionPath"][-1:] == ["1. Chuẩn đầu ra"])
    assert first_outcomes["sectionNo"] == "1"
    assert {
        "ref": "s7",
        "page": None,
        "sectionPath": by_ref["s7"]["sectionPath"],
        "sectionNo": "3.1",
    } in result["outline"]
    assert result["embeddingModel"] == "fake-embedding"
    assert result["tokenEstimate"] == "chars/3.0"


@pytest.mark.parametrize("fmt", ["md", "txt", "docx", "pdf"])
async def test_ingests_sample_spec_in_every_format(db, fmt: str) -> None:
    h = Harness(db)
    h.files.files[STORAGE] = (SAMPLE / f"spec.{fmt}").read_bytes()
    job = await h.run(payload(fmt), read=read_document_isolated)
    assert job.status == "succeeded", job.error
    pages = await h.kb.load_active_pages(DOC)
    assert job.result is not None and job.result["unitCount"] == len(pages)
    source = (SAMPLE / "spec.md").read_text("utf-8")
    report = measure_coverage(source, [Unit(p.ref, p.page, p.section_path, p.text) for p in pages])
    for name in ("sentence_recall", "table_rate", "code_rate"):
        assert getattr(report, name) >= THRESHOLDS[fmt][name], (fmt, name, report.missing)
    if fmt == "pdf":
        assert all(p.page is not None for p in pages)
    else:
        assert all(p.page is None for p in pages)
    if fmt in ("md", "docx"):
        assert "normalizePlate" in job.result["suggestions"]["protectedIdentifiers"]


class RecordingEmbedder(FakeEmbedder):
    def __init__(self) -> None:
        super().__init__()
        self.inputs: list[str] = []

    async def embed(self, texts):
        self.inputs.extend(texts)
        return await super().embed(texts)


async def test_ingestion_embeds_titled_chunks(db) -> None:
    h = Harness(db)
    embedder = RecordingEmbedder()
    job = await h.run(embedder=embedder)
    assert job.status == "succeeded" and job.result is not None
    assert len(embedder.inputs) == job.result["chunkCount"]
    assert all(t.startswith("title: ") and " | text: " in t for t in embedder.inputs)


class FailOnCall(FakeEmbedder):
    def __init__(self, fail_on: int) -> None:
        super().__init__()
        self.calls = 0
        self.fail_on = fail_on

    async def embed(self, texts):
        self.calls += 1
        if self.calls == self.fail_on:
            raise ProviderError("gemini", "server_error", retryable=True)
        return await super().embed(texts)


async def test_retry_after_failure_switches_runs_atomically(db) -> None:
    h = Harness(db)
    first = await h.run()
    assert first.result is not None
    run1 = first.result["ingestRunId"]
    pages_before = await h.kb.load_active_pages(DOC)

    second = await h.run_again(first.job_id, embedder=FailOnCall(fail_on=3))
    assert second.status == "queued"  # lỗi tạm thời: xếp lại
    pages = await h.kb.load_active_pages(DOC)
    assert pages == pages_before and {p.run_id for p in pages} == {run1}
    assert await db.kbpages.count_documents({"ingestRunId": {"$ne": run1}}) == 0
    assert await db.kbchunks.count_documents({"ingestRunId": {"$ne": run1}}) == 0

    third = await h.run_again(first.job_id)
    assert third.status == "succeeded" and third.result is not None
    run3 = third.result["ingestRunId"]
    assert run3 != run1
    assert {p.run_id for p in await h.kb.load_active_pages(DOC)} == {run3}
    assert await db.kbpages.count_documents({"ingestRunId": run1}) == 0
    assert await db.kbchunks.count_documents({"ingestRunId": run1}) == 0


async def test_reader_error_is_permanent(db) -> None:
    h = Harness(db)
    h.files.files[STORAGE] = b"%PDF-1.4 rac"
    job = await h.run(payload("pdf"))
    assert job.status == "failed" and job.attempts == 1
    assert job.error is not None and job.error.code == "parse_failed"
    assert await db.kbpages.count_documents({}) == 0


async def test_storage_missing(db) -> None:
    h = Harness(db)
    h.files.files.clear()
    job = await h.run()
    assert job.status == "failed" and job.error is not None
    assert job.error.code == "storage_not_found"


async def test_file_larger_than_limit_is_not_downloaded(db) -> None:
    h = Harness(db, spec_max_bytes=10)
    job = await h.run()
    assert job.status == "failed" and job.error is not None
    assert job.error.code == "limit_exceeded"
    assert h.files.body_reads == 0


async def test_gridfs_source_rejects_large_and_missing_files(db) -> None:
    bucket = AsyncGridFSBucket(db, bucket_name="documents")
    file_id = await bucket.upload_from_stream("f.txt", b"x" * 20)
    source = GridFsFileSource(db, "documents")
    with pytest.raises(FileTooLarge):
        await source.read(str(file_id), max_bytes=10)
    assert await source.read(str(file_id), max_bytes=20) == b"x" * 20
    with pytest.raises(StorageNotFound):
        await source.read(str(ObjectId()), max_bytes=20)
    with pytest.raises(StorageNotFound):
        await source.read("không-phải-id", max_bytes=20)


class ShortEmbedder(FakeEmbedder):
    async def embed(self, texts):
        return (await super().embed(texts))[:-1]


async def test_embedder_misaligned_response_fails_without_chunks(db) -> None:
    h = Harness(db)
    job = await h.run(embedder=ShortEmbedder())
    assert job.status == "failed" and job.error is not None
    assert job.error.code == "provider_unavailable"
    assert await db.kbchunks.count_documents({}) == 0
    assert await db.kbpages.count_documents({}) == 0


class HookKb(KbStore):
    def __init__(self, db) -> None:
        super().__init__(db)
        self.before_activate = None
        self.after_activate = None
        self.before_insert_chunks = None

    async def insert_chunks(self, chunks) -> None:
        if self.before_insert_chunks:
            await self.before_insert_chunks()
        await super().insert_chunks(chunks)

    async def activate(self, doc, *, expected_run_id):
        if self.before_activate:
            await self.before_activate()
        ok = await super().activate(doc, expected_run_id=expected_run_id)
        if self.after_activate:
            await self.after_activate()
        return ok


async def _first_run(h: Harness) -> str:
    first = await h.run()
    assert first.result is not None
    return first.result["ingestRunId"]


async def test_lost_lease_drops_own_run(db) -> None:
    h = Harness(db)
    kb = HookKb(db)
    h.kb = kb
    run1 = await _first_run(h)

    async def steal() -> None:
        h.clock.advance(301)
        assert await h.queue.claim(types=TYPES) is not None

    kb.before_insert_chunks = steal
    job = await h.run_again(await _jid(db))
    assert job.status == "running"  # job thuộc về worker mới
    doc = await kb.get_document(DOC)
    assert doc is not None and doc.active_run_id == run1
    assert await db.kbpages.count_documents({"ingestRunId": {"$ne": run1}}) == 0
    assert await db.kbchunks.count_documents({"ingestRunId": {"$ne": run1}}) == 0


async def _jid(db) -> str:
    raw = await db.jobs.find_one({})
    return str(raw["_id"])


async def test_lease_lost_between_heartbeat_and_activate_keeps_old_run(db) -> None:
    h = Harness(db)
    kb = HookKb(db)
    h.kb = kb
    run1 = await _first_run(h)
    pages_before = await kb.load_active_pages(DOC)

    async def steal() -> None:
        h.clock.advance(301)
        assert await h.queue.claim(types=TYPES) is not None

    kb.before_activate = steal
    await h.run_again(await _jid(db))
    doc = await kb.get_document(DOC)
    assert doc is not None and doc.active_run_id == run1
    assert await kb.load_active_pages(DOC) == pages_before
    assert await db.kbchunks.count_documents({"ingestRunId": run1}) > 0
    assert await db.kbpages.count_documents({"ingestRunId": {"$ne": run1}}) == 0
    assert await db.kbchunks.count_documents({"ingestRunId": {"$ne": run1}}) == 0


class NoCompleteQueue(JobQueue):
    async def complete(self, claimed, result) -> bool:
        return False


async def test_complete_false_restores_previous_run(db) -> None:
    h = Harness(db)
    run1 = await _first_run(h)
    pages_before = await h.kb.load_active_pages(DOC)
    h.queue = NoCompleteQueue(db, lease_s=300, max_attempts=3, clock=h.clock)
    await h.run_again(await _jid(db))
    doc = await h.kb.get_document(DOC)
    assert doc is not None and doc.active_run_id == run1
    assert await h.kb.load_active_pages(DOC) == pages_before
    assert await db.kbpages.count_documents({"ingestRunId": {"$ne": run1}}) == 0
    assert await db.kbchunks.count_documents({"ingestRunId": {"$ne": run1}}) == 0


async def _assert_nothing_left(db) -> None:
    assert await db.kbdocuments.count_documents({}) == 0
    assert await db.kbpages.count_documents({}) == 0
    assert await db.kbchunks.count_documents({}) == 0


class CancelingEmbedder(FakeEmbedder):
    def __init__(self, h: Harness) -> None:
        super().__init__()
        self.h = h

    async def embed(self, texts):
        await self.h.queue.cancel_for_document(DOC)
        await self.h.kb.delete_document(DOC)
        return await super().embed(texts)


async def test_cancel_during_embedding_leaves_nothing(db) -> None:
    h = Harness(db)
    job = await h.run(embedder=CancelingEmbedder(h))
    assert job.status == "failed" and job.error is not None and job.error.code == "canceled"
    await _assert_nothing_left(db)


async def test_cancel_during_storing_leaves_nothing(db) -> None:
    h = Harness(db)
    kb = HookKb(db)
    h.kb = kb

    async def cancel() -> None:
        await h.queue.cancel_for_document(DOC)
        await kb.delete_document(DOC)

    kb.before_insert_chunks = cancel
    job = await h.run()
    assert job.status == "failed" and job.error is not None and job.error.code == "canceled"
    await _assert_nothing_left(db)


async def test_cancel_right_after_activate_leaves_nothing(db) -> None:
    h = Harness(db)
    kb = HookKb(db)
    h.kb = kb

    async def cancel() -> None:
        await h.queue.cancel_for_document(DOC)
        await kb.delete_document(DOC)

    kb.after_activate = cancel
    job = await h.run()
    assert job.status == "failed" and job.error is not None and job.error.code == "canceled"
    await _assert_nothing_left(db)


async def test_budget_warning(db) -> None:
    h = Harness(db, full_context_token_budget=10)
    job = await h.run()
    assert job.result is not None
    codes = [w["code"] for w in job.result["warnings"]]
    assert "exceeds_full_context_budget" in codes
    warning = next(w for w in job.result["warnings"] if w["code"] == "exceeds_full_context_budget")
    assert warning["count"] == job.result["specTokens"]
