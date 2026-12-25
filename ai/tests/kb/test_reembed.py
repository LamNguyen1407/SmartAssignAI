import asyncio
from collections.abc import Sequence

import pytest
from conftest import make_settings, wait_searchable

from pipelines.kb.reembed import ReembedResult, reembed_document
from pipelines.kb.store import KbChunk, KbDocument, KbPage, KbStore
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.errors import ProviderError
from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE, document_embedding_text
from pipelines.retrieval.indexes import EMBEDDING_DIMS, ensure_search_indexes, wait_queryable
from pipelines.retrieval.retrieve import RetrievalUnavailable, retrieval_settings, retrieve
from pipelines.retrieval.search import AtlasChunkSearch, chunk_filter

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

DOC = "665f00000000000000000101"
TEXTS = ("Phí chiếm chỗ là 5.000 đồng.", "Biển số được chuẩn hoá.", "Hạn nộp là tuần 12.")


class RecordingEmbedder(FakeEmbedder):
    def __init__(self, *, model: str = "fake-embedding", fail_at: int | None = None) -> None:
        super().__init__()
        self.model = model
        self.calls: list[list[str]] = []
        self._fail_at = fail_at

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        self.calls.append(list(texts))
        if len(self.calls) == self._fail_at:
            raise ProviderError("gemini", "rate_limited", retryable=True)
        return await super().embed(texts)


def page(run: str, index: int) -> KbPage:
    return KbPage(DOC, run, index, f"s{index}", None, (f"{index}. Mục",), str(index), TEXTS[index])


def chunk(run: str, index: int) -> KbChunk:
    return KbChunk(
        document_id=DOC,
        assignment_id="665f00000000000000000201",
        course_id="665f00000000000000000301",
        kind="spec",
        version=1,
        ref=f"s{index}",
        page=None,
        section_path=(f"{index}. Mục",),
        section_no=str(index),
        text=TEXTS[index],
        context_note=f"KTLT · {index}. Mục",
        embedding=[1.0, *[0.0] * (EMBEDDING_DIMS - 1)],
        embedding_model="fake-embedding",
        embedding_recipe=EMBEDDING_RECIPE,
        run_id=run,
    )


async def old_document(db) -> KbDocument:
    """Đề nạp trước khi chunk có `embeddingRecipe`: lượt hiệu lực `new`, lượt cũ `old` chưa dọn."""
    kb = KbStore(db)
    await kb.ensure_indexes()
    for run in ("old", "new"):
        await kb.insert_pages([page(run, i) for i in range(3)])
        await kb.insert_chunks([chunk(run, i) for i in range(3)])
    await db.kbchunks.update_many({}, {"$unset": {"embeddingRecipe": ""}})
    assignment, course = "665f00000000000000000201", "665f00000000000000000301"
    doc = KbDocument(DOC, assignment, course, 1, "md", "new", 10, 3)
    assert await kb.activate(doc, expected_run_id=None)
    return doc


async def snapshot(db, *without: str) -> list[dict]:
    rows = [raw async for raw in db.kbchunks.find({}).sort("_id", 1)]
    return [{k: v for k, v in raw.items() if k not in without} for raw in rows]


async def ask(db, doc: KbDocument):
    return await retrieve(
        "Phí chiếm chỗ là bao nhiêu?",
        doc,
        await KbStore(db).load_active_pages(DOC),
        embedder=FakeEmbedder(),
        search=AtlasChunkSearch(db["kbchunks"], num_candidates=100),
        settings=retrieval_settings(make_settings()),
    )


async def test_reembed_makes_an_old_document_searchable(db) -> None:
    doc = await old_document(db)
    await ensure_search_indexes(db.kbchunks, dims=EMBEDDING_DIMS)
    assert await wait_queryable(db.kbchunks, dims=EMBEDDING_DIMS, timeout_s=120)
    await wait_searchable(db.kbchunks, DOC, "new")
    with pytest.raises(RetrievalUnavailable) as refused:
        await ask(db, doc)
    assert refused.value.reason == "embedding_recipe_mismatch"

    vector_fields = ("embedding", "embeddingModel", "embeddingRecipe")
    before = await snapshot(db, *vector_fields)
    pages = [raw async for raw in db.kbpages.find({})]
    active = await db.kbdocuments.find_one({})
    embedder = RecordingEmbedder()
    result = await reembed_document(KbStore(db), embedder, DOC, dry_run=False)

    assert result == ReembedResult(chunks=3, stale=3, updated=3, remaining=0)
    assert embedder.calls == [
        [document_embedding_text(f"KTLT · {i}. Mục", TEXTS[i]) for i in range(3)]
    ]
    assert await snapshot(db, *vector_fields) == before
    assert [raw async for raw in db.kbpages.find({})] == pages
    assert await db.kbdocuments.find_one({}) == active
    assert (await ask(db, doc)).passages


async def test_reembed_leaves_other_runs_alone(db) -> None:
    await old_document(db)
    old_run = {"ingestRunId": "old"}
    before = [raw async for raw in db.kbchunks.find(old_run)]
    await reembed_document(KbStore(db), FakeEmbedder(), DOC, dry_run=False)
    assert [raw async for raw in db.kbchunks.find(old_run)] == before


async def test_reembed_dry_run_writes_nothing(db) -> None:
    await old_document(db)
    before = await snapshot(db)
    embedder = RecordingEmbedder()
    result = await reembed_document(KbStore(db), embedder, DOC, dry_run=True)
    assert result == ReembedResult(chunks=3, stale=3, updated=0, remaining=3)
    assert embedder.calls == [] and await snapshot(db) == before


async def test_reembed_twice_is_a_no_op(db) -> None:
    await old_document(db)
    await reembed_document(KbStore(db), FakeEmbedder(), DOC, dry_run=False)
    before = await snapshot(db)
    embedder = RecordingEmbedder()
    again = await reembed_document(KbStore(db), embedder, DOC, dry_run=False)
    assert again == ReembedResult(chunks=3, stale=0, updated=0, remaining=0)
    assert embedder.calls == [] and await snapshot(db) == before


async def test_reembed_never_ends_with_two_models(db) -> None:
    doc = await old_document(db)
    kb = KbStore(db)
    search = AtlasChunkSearch(db["kbchunks"], num_candidates=100)
    with pytest.raises(ProviderError):
        await reembed_document(
            kb, RecordingEmbedder(model="a", fail_at=2), DOC, dry_run=False, batch_size=2
        )
    result = await reembed_document(kb, RecordingEmbedder(model="b"), DOC, dry_run=False)
    assert result == ReembedResult(chunks=3, stale=3, updated=3, remaining=0)
    assert await search.embedding_models(chunk_filter(doc)) == {"b"}


async def test_another_model_makes_a_current_recipe_stale(db) -> None:
    await old_document(db)
    kb = KbStore(db)
    await reembed_document(kb, RecordingEmbedder(model="a"), DOC, dry_run=False)
    counted = await reembed_document(kb, RecordingEmbedder(model="b"), DOC, dry_run=True)
    assert counted == ReembedResult(chunks=3, stale=3, updated=0, remaining=3)
    assert (await reembed_document(kb, RecordingEmbedder(model="a"), DOC, dry_run=True)).stale == 0


async def test_fake_embedder_does_not_overwrite_real_vectors(db) -> None:
    await old_document(db)
    kb = KbStore(db)
    await reembed_document(kb, RecordingEmbedder(model="gemini-embedding-2"), DOC, dry_run=False)
    before = await snapshot(db)
    with pytest.raises(ProviderError) as refused:
        await reembed_document(kb, FakeEmbedder(), DOC, dry_run=False)
    assert refused.value.code == "fake_embedder_refused" and refused.value.retryable is False
    assert await snapshot(db) == before


class SlowEmbedder(RecordingEmbedder):
    """Lô đầu xong ngay, các lô sau không trả lời."""

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        if self.calls:
            await asyncio.sleep(30)
        return await super().embed(texts)


async def test_reembed_returns_what_was_done_when_time_is_up(db) -> None:
    await old_document(db)
    async with asyncio.timeout(5):
        result = await reembed_document(
            KbStore(db), SlowEmbedder(), DOC, dry_run=False, batch_size=2, budget_s=0.5
        )
    assert result == ReembedResult(chunks=3, stale=3, updated=2, remaining=1)


async def test_pause_between_batches_counts_toward_the_budget(db) -> None:
    await old_document(db)
    embedder = RecordingEmbedder()
    async with asyncio.timeout(5):
        result = await reembed_document(
            KbStore(db), embedder, DOC,
            dry_run=False, batch_size=2, batch_interval_s=30, budget_s=0.5,
        )  # fmt: skip
    assert result is not None and (result.updated, result.remaining) == (2, 1)
    assert len(embedder.calls) == 1


async def test_nothing_done_in_time_is_a_provider_error(db) -> None:
    await old_document(db)
    slow = SlowEmbedder()
    slow.calls.append([])
    with pytest.raises(ProviderError) as late:
        await reembed_document(KbStore(db), slow, DOC, dry_run=False, budget_s=0.2)
    assert late.value.code == "timeout" and late.value.retryable is True


async def test_reembed_stops_at_the_limit(db) -> None:
    await old_document(db)
    first = await reembed_document(KbStore(db), FakeEmbedder(), DOC, dry_run=False, limit=2)
    assert first == ReembedResult(chunks=3, stale=3, updated=2, remaining=1)
    rest = await reembed_document(KbStore(db), FakeEmbedder(), DOC, dry_run=False, limit=2)
    assert rest == ReembedResult(chunks=3, stale=1, updated=1, remaining=0)


async def test_reembed_resumes_after_a_failure(db) -> None:
    doc = await old_document(db)
    kb = KbStore(db)
    search = AtlasChunkSearch(db["kbchunks"], num_candidates=100)
    with pytest.raises(ProviderError):
        await reembed_document(kb, RecordingEmbedder(fail_at=2), DOC, dry_run=False, batch_size=2)
    assert await db.kbchunks.count_documents({"embeddingRecipe": EMBEDDING_RECIPE}) == 2
    assert await search.embedding_recipe(chunk_filter(doc)) == 0  # vẫn bị từ chối

    embedder = RecordingEmbedder()
    result = await reembed_document(kb, embedder, DOC, dry_run=False, batch_size=2)
    assert result == ReembedResult(chunks=3, stale=1, updated=1, remaining=0)
    assert embedder.calls == [[document_embedding_text("KTLT · 2. Mục", TEXTS[2])]]
    assert await search.embedding_recipe(chunk_filter(doc)) == EMBEDDING_RECIPE


async def test_reembed_does_not_overwrite_a_parallel_run(db) -> None:
    await old_document(db)
    kb = KbStore(db)

    class Overtaken(FakeEmbedder):
        async def embed(self, texts: Sequence[str]) -> list[list[float]]:
            await reembed_document(kb, FakeEmbedder(), DOC, dry_run=False)
            return [[9.0] * EMBEDDING_DIMS for _ in texts]

    result = await reembed_document(kb, Overtaken(), DOC, dry_run=False)
    assert result == ReembedResult(chunks=3, stale=3, updated=0, remaining=0)
    assert await db.kbchunks.count_documents({"embedding": 9.0}) == 0


async def test_unknown_document_is_none(db) -> None:
    assert await reembed_document(KbStore(db), FakeEmbedder(), DOC, dry_run=False) is None
