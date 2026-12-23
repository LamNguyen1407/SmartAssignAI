import json
import logging
import uuid

import anyio.to_thread
import pytest
from conftest import make_settings
from pymongo import AsyncMongoClient
from pymongo.errors import OperationFailure
from pymongo.operations import SearchIndexModel

from app import deps as deps_module
from app import search_indexes
from app.deps import build_deps, close_deps
from pipelines.kb.store import KbStore
from pipelines.retrieval.indexes import (
    EMBEDDING_DIMS,
    FILTER_FIELDS,
    TEXT_INDEX,
    VECTOR_INDEX,
    ensure_search_indexes,
    index_states,
    text_index_model,
    vector_index_model,
    wait_queryable,
)

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]


async def _definitions(coll) -> dict[str, dict]:
    cursor = await coll.list_search_indexes()
    return {raw["name"]: raw["latestDefinition"] async for raw in cursor}


async def test_ensure_creates_both_and_is_idempotent(db) -> None:
    await KbStore(db).ensure_indexes()
    for _ in range(2):
        states = await ensure_search_indexes(db.kbchunks, dims=EMBEDDING_DIMS)
        assert [s.name for s in states] == [VECTOR_INDEX, TEXT_INDEX]
        assert all(s.exists and s.matches for s in states)
        cursor = await db.kbchunks.list_search_indexes()
        names = [raw["name"] async for raw in cursor]
        assert sorted(names) == sorted([VECTOR_INDEX, TEXT_INDEX])


async def test_states_without_collection(db) -> None:
    states = await index_states(db.kbchunks, dims=EMBEDDING_DIMS)
    assert [(s.name, s.exists, s.queryable, s.matches) for s in states] == [
        (VECTOR_INDEX, False, False, None),
        (TEXT_INDEX, False, False, None),
    ]


async def test_indexes_become_queryable(db) -> None:
    await KbStore(db).ensure_indexes()
    assert await wait_queryable(db.kbchunks, dims=EMBEDDING_DIMS, timeout_s=0) is False
    await ensure_search_indexes(db.kbchunks, dims=EMBEDDING_DIMS)
    assert await wait_queryable(db.kbchunks, dims=EMBEDDING_DIMS, timeout_s=120) is True


async def test_definitions(db) -> None:
    await KbStore(db).ensure_indexes()
    await ensure_search_indexes(db.kbchunks, dims=EMBEDDING_DIMS)
    stored = await _definitions(db.kbchunks)

    fields = stored[VECTOR_INDEX]["fields"]
    (vector,) = [f for f in fields if f["type"] == "vector"]
    assert vector["path"] == "embedding" and vector["numDimensions"] == 768
    assert vector["similarity"] == "cosine"
    assert sorted(f["path"] for f in fields if f["type"] == "filter") == sorted(FILTER_FIELDS)

    mappings = stored[TEXT_INDEX]["mappings"]
    assert mappings["dynamic"] is False
    kinds = {path: spec["type"] for path, spec in mappings["fields"].items()}
    assert kinds == {
        "text": "string",
        "contextNote": "string",
        **dict.fromkeys(FILTER_FIELDS, "token"),
    }

    for model in (vector_index_model(EMBEDDING_DIMS), text_index_model()):
        assert len(json.dumps(model.document["definition"])) < 3072  # giới hạn của Free


async def test_existing_index_is_not_modified(db) -> None:
    await KbStore(db).ensure_indexes()
    other = {"mappings": {"dynamic": False, "fields": {"text": {"type": "string"}}}}
    await db.kbchunks.create_search_index(SearchIndexModel(other, name=TEXT_INDEX, type="search"))
    before = (await _definitions(db.kbchunks))[TEXT_INDEX]
    states = {s.name: s for s in await ensure_search_indexes(db.kbchunks, dims=EMBEDDING_DIMS)}
    assert states[TEXT_INDEX].exists and states[TEXT_INDEX].matches is False
    assert states[VECTOR_INDEX].matches is True
    assert (await _definitions(db.kbchunks))[TEXT_INDEX] == before


async def test_vector_index_with_other_dims_does_not_match(db) -> None:
    await KbStore(db).ensure_indexes()
    await db.kbchunks.create_search_index(vector_index_model(4))
    states = {s.name: s for s in await index_states(db.kbchunks, dims=EMBEDDING_DIMS)}
    assert states[VECTOR_INDEX].matches is False


async def test_cli_missing_env_prints_names(monkeypatch, capsys) -> None:
    monkeypatch.delenv("MONGODB_URI", raising=False)
    monkeypatch.delenv("MONGODB_DB", raising=False)
    assert await anyio.to_thread.run_sync(search_indexes.main, []) == 2
    err = capsys.readouterr().err
    assert "MONGODB_URI" in err and "MONGODB_DB" in err


async def test_cli_ok(mongo_uri: str, monkeypatch, capsys) -> None:
    name = f"t_{uuid.uuid4().hex[:12]}"
    monkeypatch.setenv("MONGODB_URI", mongo_uri)
    monkeypatch.setenv("MONGODB_DB", name)
    try:
        assert await anyio.to_thread.run_sync(search_indexes.main, ["--wait", "120"]) == 0
    finally:
        client = AsyncMongoClient(mongo_uri)
        await client.drop_database(name)
        await client.close()
    captured = capsys.readouterr()
    assert VECTOR_INDEX in captured.out and TEXT_INDEX in captured.out
    assert mongo_uri not in captured.out + captured.err


async def test_cli_unreachable_does_not_leak_uri(monkeypatch, capsys) -> None:
    uri = "mongodb://secret-user:secret-pass@127.0.0.1:1/?serverSelectionTimeoutMS=200"
    monkeypatch.setenv("MONGODB_URI", uri)
    monkeypatch.setenv("MONGODB_DB", "x")
    assert await anyio.to_thread.run_sync(search_indexes.main, []) == 1
    captured = capsys.readouterr()
    assert "secret" not in captured.out + captured.err and "127.0.0.1" not in captured.err


async def test_build_deps_creates_search_indexes(mongo_uri: str) -> None:
    name = f"t_{uuid.uuid4().hex[:12]}"
    built = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=name))
    try:
        states = await index_states(built.db.kbchunks, dims=EMBEDDING_DIMS)
        assert all(s.exists for s in states)
    finally:
        await built.client.drop_database(name)
        await close_deps(built)


async def test_build_deps_survives_index_error(mongo_uri: str, monkeypatch, caplog) -> None:
    calls = 0

    async def refuse(*args: object, **kwargs: object) -> None:
        nonlocal calls
        calls += 1
        raise OperationFailure("maximum number of search indexes", code=8000)

    monkeypatch.setattr(deps_module, "ensure_search_indexes", refuse)
    name = f"t_{uuid.uuid4().hex[:12]}"
    settings = make_settings(mongodb_uri=mongo_uri, mongodb_db=name)
    with caplog.at_level(logging.INFO):
        built = await build_deps(settings)
    await built.client.drop_database(name)
    await close_deps(built)
    (record,) = [r for r in caplog.records if r.getMessage() == "search_index_ensure_failed"]
    assert record.fields == {"code": 8000} and calls == 1

    without = await build_deps(settings, create_indexes=False)
    await close_deps(without)
    assert calls == 1
