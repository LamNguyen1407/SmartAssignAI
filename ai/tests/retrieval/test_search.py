import pytest
from conftest import SearchFixture

from pipelines.llm.embedding import FakeEmbedder
from pipelines.retrieval.embedding_text import query_embedding_text
from pipelines.retrieval.search import AtlasChunkSearch, SearchUnavailable, chunk_filter

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]


def _search(fixture: SearchFixture) -> AtlasChunkSearch:
    return AtlasChunkSearch(fixture.db["kbchunks"], num_candidates=100)


async def _active_ids(fixture: SearchFixture) -> set[str]:
    cursor = fixture.db["kbchunks"].find(chunk_filter(fixture.doc), {"_id": 1})
    return {str(raw["_id"]) async for raw in cursor}


async def test_ready_with_queryable_indexes(search_db: SearchFixture) -> None:
    assert await _search(search_db).ready() is True


async def test_vector_returns_only_active_run_of_document(search_db: SearchFixture) -> None:
    question = query_embedding_text("phí chiếm chỗ khi sạc quá 60 phút")
    (vector,) = await FakeEmbedder().embed([question])
    hits = await _search(search_db).vector(vector, chunk_filter(search_db.doc), 20)
    active = await _active_ids(search_db)
    assert len(hits) == min(20, len(active))
    assert {h.chunk_id for h in hits} <= active
    assert [h.score for h in hits] == sorted((h.score for h in hits), reverse=True)
    assert any(h.section_path[-1].startswith("3.2.") for h in hits[:3])
    refs = {p.ref for p in search_db.pages}
    assert all(h.ref in refs and h.page is None for h in hits)


async def test_text_search_filters_by_run_and_document(search_db: SearchFixture) -> None:
    hits = await _search(search_db).text("chiếm chỗ", chunk_filter(search_db.doc), 20)
    assert hits and {h.chunk_id for h in hits} <= await _active_ids(search_db)
    assert all(h.score > 0 for h in hits)


async def test_text_search_respects_k(search_db: SearchFixture) -> None:
    assert len(await _search(search_db).text("phiên sạc", chunk_filter(search_db.doc), 2)) == 2


async def test_blank_text_query_returns_empty(search_db: SearchFixture) -> None:
    assert await _search(search_db).text("  \n ", chunk_filter(search_db.doc), 20) == []


async def test_ready_false_without_indexes(db) -> None:
    await db["kbchunks"].insert_one({"documentId": "d"})
    assert await AtlasChunkSearch(db["kbchunks"], num_candidates=100).ready() is False


async def test_embedding_models_of_active_run(search_db: SearchFixture) -> None:
    search = _search(search_db)
    assert await search.embedding_models(chunk_filter(search_db.doc)) == {"fake-embedding"}
    assert await search.embedding_models({"documentId": "x", "ingestRunId": "y"}) == set()


async def test_every_embedding_model_of_the_run_is_reported(db) -> None:
    run = {"documentId": "d", "ingestRunId": "r"}
    await db["kbchunks"].insert_many([{**run, "embeddingModel": m} for m in ("a", "a", "b")])
    await db["kbchunks"].insert_one({**run, "ingestRunId": "other", "embeddingModel": "c"})
    search = AtlasChunkSearch(db["kbchunks"], num_candidates=100)
    assert await search.embedding_models(run) == {"a", "b"}


async def test_smallest_recipe_wins(db) -> None:
    run = {"documentId": "d", "ingestRunId": "r"}
    await db["kbchunks"].insert_many(
        [
            {**run, "embeddingRecipe": 2},
            {**run, "embeddingRecipe": 2},
            {**run, "ingestRunId": "other"},
        ]
    )
    search = AtlasChunkSearch(db["kbchunks"], num_candidates=100)
    assert await search.embedding_recipe(run) == 2
    await db["kbchunks"].insert_one(dict(run))  # nạp trước khi có field
    assert await search.embedding_recipe(run) == 0
    assert await search.embedding_recipe({**run, "documentId": "x"}) is None


async def test_bad_vector_maps_to_search_failed(search_db: SearchFixture) -> None:
    with pytest.raises(SearchUnavailable) as exc:
        await _search(search_db).vector([0.1, 0.2, 0.3], chunk_filter(search_db.doc), 5)
    assert exc.value.reason == "search_failed"
