import asyncio
import contextlib
import os
import uuid
from collections.abc import AsyncIterator, Iterator
from dataclasses import dataclass, replace
from datetime import UTC
from typing import TYPE_CHECKING

import pytest
from pymongo import AsyncMongoClient
from pymongo.asynchronous.collection import AsyncCollection
from pymongo.asynchronous.database import AsyncDatabase

from app.settings import Settings, load_settings
from pipelines.kb.chunking import ChunkContext, build_chunks
from pipelines.kb.store import KbChunk, KbDocument, KbPage, KbStore
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.types import Usage
from pipelines.readers import Unit
from pipelines.readers.headings import section_no
from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE, document_embedding_text
from pipelines.retrieval.indexes import (
    EMBEDDING_DIMS,
    TEXT_INDEX,
    VECTOR_INDEX,
    ensure_search_indexes,
    wait_queryable,
)

if TYPE_CHECKING:
    from runner.docker_sandbox import DockerSandbox

BASE_ENV = {
    "AI_SERVICE_TOKEN": "t" * 40,
    "MONGODB_URI": "mongodb://127.0.0.1:27017/?directConnection=true",
    "MONGODB_DB": "unused",
    "LLM_PROVIDER": "fake",
}


def make_settings(**overrides: object) -> Settings:
    return replace(load_settings(BASE_ENV), **overrides)


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


class _RecordingHandle:
    trace_id = "trace-test-1"

    def __init__(self, trace: dict) -> None:
        self._trace = trace

    @contextlib.contextmanager
    def span(self, name: str) -> Iterator[None]:
        self._trace["spans"].append(name)
        yield

    def generation(self, name: str, model: str, usage: Usage) -> None:
        self._trace["generations"].append((name, model, usage))

    def event(self, name: str, metadata: dict[str, object]) -> None:
        self._trace["events"].append((name, metadata))


class RecordingTracer:
    """Bản giả ở biên Langfuse, cùng giao diện `Tracer`."""

    def __init__(self) -> None:
        self.traces: list[dict] = []
        self.scores: list[tuple[str, bool]] = []

    @contextlib.contextmanager
    def answer_trace(self, request_id: str, user_ref: str) -> Iterator[_RecordingHandle]:
        with self.task_trace("answer", request_id, user_ref) as handle:
            yield handle

    @contextlib.contextmanager
    def task_trace(self, name: str, request_id: str, user_ref: str) -> Iterator[_RecordingHandle]:
        trace: dict = {
            "name": name,
            "request_id": request_id,
            "user_ref": user_ref,
            "spans": [],
            "generations": [],
            "events": [],
        }
        self.traces.append(trace)
        yield _RecordingHandle(trace)

    def score_feedback(self, trace_id: str, correct: bool) -> bool:
        self.scores.append((trace_id, correct))
        return True

    def flush(self) -> None:
        return None


@pytest.fixture
def recording_tracer() -> RecordingTracer:
    return RecordingTracer()


def _required() -> bool:
    return os.environ.get("REQUIRE_MONGO_TESTS") == "1"


@pytest.fixture(scope="session")
def mongo_uri() -> str:
    uri = os.environ.get("MONGODB_TEST_URI", "").strip()
    if not uri:
        if _required():
            pytest.fail("MONGODB_TEST_URI chưa đặt mà REQUIRE_MONGO_TESTS=1")
        pytest.skip("MONGODB_TEST_URI chưa đặt")

    async def ping() -> None:
        client = AsyncMongoClient(uri, serverSelectionTimeoutMS=500)
        try:
            await client.admin.command("ping")
        finally:
            await client.close()

    try:
        asyncio.run(ping())
    except Exception:  # noqa: BLE001
        pytest.fail("MONGODB_TEST_URI không kết nối được tới MongoDB")
    return uri


@pytest.fixture
async def db(mongo_uri: str) -> AsyncIterator[AsyncDatabase]:
    client = AsyncMongoClient(mongo_uri, tz_aware=True, tzinfo=UTC)
    database = client[f"t_{uuid.uuid4().hex[:12]}"]
    try:
        yield database
    finally:
        await client.drop_database(database.name)
        await client.close()


def _open_sandbox(image: str) -> Iterator["DockerSandbox"]:
    # import ở đây để bản chép conftest của test khác không kéo docker-py vào
    import docker

    from runner.docker_sandbox import LABEL_RUNNER, DockerSandbox
    from runner.sandbox import SandboxUnavailable

    runner_id = "pytest-" + uuid.uuid4().hex[:8]
    try:
        sandbox = DockerSandbox.from_env(image=image, runner_id=runner_id)
        sandbox.ping()
    except SandboxUnavailable as exc:
        if os.environ.get("REQUIRE_SANDBOX_TESTS") == "1":
            pytest.fail(f"REQUIRE_SANDBOX_TESTS=1 nhưng {exc}")
        pytest.skip(str(exc))
    yield sandbox
    leftovers = sandbox.cleanup_leftovers()
    client = docker.from_env()
    try:
        filters = {"label": [f"{LABEL_RUNNER}={runner_id}"]}
        assert client.containers.list(all=True, filters=filters) == []
        assert client.volumes.list(filters=filters) == []
    finally:
        client.close()
    assert leftovers == 0, "sandbox để sót container hoặc volume"


@pytest.fixture(scope="session")
def live_sandbox() -> Iterator["DockerSandbox"]:
    from runner.docker_sandbox import DEFAULT_SANDBOX_IMAGE

    yield from _open_sandbox(os.environ.get("SANDBOX_IMAGE") or DEFAULT_SANDBOX_IMAGE)


@pytest.fixture(scope="session")
def live_static_sandbox() -> Iterator["DockerSandbox"]:
    """Sandbox của S4; image build tại máy theo `runner/static.Dockerfile`."""
    yield from _open_sandbox("smartassign-runner-static:m5")


async def wait_searchable(
    coll: AsyncCollection, document_id: str, run_id: str, *, timeout_s: float = 60
) -> None:
    """Chờ tới khi cả hai search index trả đủ chunk của lượt; hai index cập nhật độc lập."""
    flt = {"documentId": document_id, "ingestRunId": run_id}
    total = await coll.count_documents(flt)
    sample = await coll.find_one(flt, {"embedding": 1})
    assert sample is not None, "lượt không có chunk nào"
    vector = {
        "index": VECTOR_INDEX,
        "path": "embedding",
        "queryVector": sample["embedding"],
        "exact": True,
        "limit": total,
        "filter": {"$and": [{f: {"$eq": v}} for f, v in flt.items()]},
    }
    text = {
        "index": TEXT_INDEX,
        "compound": {
            "must": [{"exists": {"path": "text"}}],
            "filter": [{"equals": {"path": f, "value": v}} for f, v in flt.items()],
        },
    }
    project = {"$project": {"_id": 1}}
    async with asyncio.timeout(timeout_s):
        while True:
            by_vector = await (await coll.aggregate([{"$vectorSearch": vector}, project])).to_list()
            by_text = await (await coll.aggregate([{"$search": text}, project])).to_list()
            if len(by_vector) == len(by_text) == total:
                return
            await asyncio.sleep(0.2)


@dataclass(frozen=True)
class SearchFixture:
    db: AsyncDatabase
    doc: KbDocument
    pages: list[KbPage]


async def _store_run(kb: KbStore, doc: KbDocument, pages: list[KbPage]) -> None:
    units = [Unit(p.ref, p.page, p.section_path, p.text) for p in pages]
    context = ChunkContext("KTLT", "Trạm sạc", doc.version)
    drafts = build_chunks(units, context, make_settings().chunk_max_chars)
    embedder = FakeEmbedder()
    vectors = await embedder.embed(
        [document_embedding_text(d.context_note, d.text) for d in drafts]
    )
    await kb.insert_pages(pages)
    await kb.insert_chunks(
        [
            KbChunk(
                document_id=doc.document_id,
                assignment_id=doc.assignment_id,
                course_id=doc.course_id,
                kind="spec",
                version=doc.version,
                ref=d.ref,
                page=d.page,
                section_path=d.section_path,
                section_no=section_no(d.section_path),
                text=d.text,
                context_note=d.context_note,
                embedding=v,
                embedding_model=embedder.model,
                embedding_recipe=EMBEDDING_RECIPE,
                run_id=doc.active_run_id,
            )
            for d, v in zip(drafts, vectors, strict=True)
        ]
    )


@pytest.fixture(scope="module")
async def search_db(mongo_uri: str) -> AsyncIterator[SearchFixture]:
    """Đề mẫu ở lượt hiệu lực `r1`, lượt cũ `r0` chưa dọn, và tài liệu khác `B`; đã tìm được."""
    # import tại đây: test_mongo_marker chép riêng conftest.py ra ngoài thư mục tests
    from answer_fixtures import sample_doc, sample_pages

    client = AsyncMongoClient(mongo_uri, tz_aware=True, tzinfo=UTC)
    database = client[f"t_{uuid.uuid4().hex[:12]}"]
    try:
        kb = KbStore(database)
        await kb.ensure_indexes()
        pages = sample_pages(run_id="r1")
        doc = sample_doc(pages, active_run_id="r1")
        old = replace(doc, active_run_id="r0")
        other = replace(doc, document_id="B", active_run_id="rb")
        await _store_run(kb, doc, pages)
        await _store_run(kb, old, [replace(p, run_id="r0", text=f"CU {p.text}") for p in pages])
        await _store_run(kb, other, sample_pages("B", "rb"))
        for active in (doc, other):
            assert await kb.activate(active, expected_run_id=None)
        chunks = database["kbchunks"]
        await ensure_search_indexes(chunks, dims=EMBEDDING_DIMS)
        assert await wait_queryable(chunks, dims=EMBEDDING_DIMS, timeout_s=120)
        for run in (doc, old, other):
            await wait_searchable(chunks, run.document_id, run.active_run_id)
        yield SearchFixture(database, doc, pages)
    finally:
        await client.drop_database(database.name)
        await client.close()


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if os.environ.get("RUN_SANDBOX_TESTS") != "1":
        no_sandbox = pytest.mark.skip(reason="RUN_SANDBOX_TESTS khác 1")
        for item in items:
            if "sandbox" in item.keywords:
                item.add_marker(no_sandbox)
    if os.environ.get("MONGODB_TEST_URI", "").strip() or _required():
        return
    skip = pytest.mark.skip(reason="MONGODB_TEST_URI chưa đặt")
    for item in items:
        if "mongo" in item.keywords:
            item.add_marker(skip)


def pytest_terminal_summary(terminalreporter: pytest.TerminalReporter) -> None:
    """Trên GitHub Actions, mỗi test lỗi thành một chú thích: log cần đăng nhập, chú thích thì không."""
    if os.environ.get("GITHUB_ACTIONS") != "true":
        return
    for kind in ("failed", "error"):
        for report in terminalreporter.getreports(kind):
            text = f"{report.longreprtext[-1500:]}\nstderr: {report.capstderr[-600:]}"
            text = text.replace("%", "%25")
            text = text.replace("\r", "%0D").replace("\n", "%0A")
            title = report.nodeid.replace("%", "%25").replace(":", "%3A").replace(",", "%2C")
            terminalreporter.write_line(f"::error title={title}::{text}")
