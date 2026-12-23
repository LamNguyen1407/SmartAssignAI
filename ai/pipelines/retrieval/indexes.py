"""Hai search index trên `kbchunks` (K15): tạo index còn thiếu, không xoá, không sửa."""

import asyncio
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from pymongo.asynchronous.collection import AsyncCollection
from pymongo.operations import SearchIndexModel

VECTOR_INDEX = "kb_chunk_vector"
TEXT_INDEX = "kb_chunk_text"
FILTER_FIELDS = ("documentId", "ingestRunId", "assignmentId", "kind")
EMBEDDING_DIMS = 768


@dataclass(frozen=True)
class IndexState:
    name: str
    exists: bool
    status: str | None
    queryable: bool
    matches: bool | None


def vector_index_model(dims: int) -> SearchIndexModel:
    vector = {
        "type": "vector",
        "path": "embedding",
        "numDimensions": dims,
        "similarity": "cosine",
    }
    filters = [{"type": "filter", "path": f} for f in FILTER_FIELDS]
    return SearchIndexModel({"fields": [vector, *filters]}, name=VECTOR_INDEX, type="vectorSearch")


def text_index_model() -> SearchIndexModel:
    fields = {
        "text": {"type": "string"},
        "contextNote": {"type": "string"},
        **{f: {"type": "token"} for f in FILTER_FIELDS},
    }
    return SearchIndexModel(
        {"mappings": {"dynamic": False, "fields": fields}}, name=TEXT_INDEX, type="search"
    )


def _models(dims: int) -> dict[str, SearchIndexModel]:
    return {VECTOR_INDEX: vector_index_model(dims), TEXT_INDEX: text_index_model()}


def _covers(expected: Any, actual: Any) -> bool:
    """So chỉ trên khoá mình khai báo: server tự thêm mặc định vào định nghĩa đã lưu."""
    if isinstance(expected, Mapping):
        return isinstance(actual, Mapping) and all(
            key in actual and _covers(value, actual[key]) for key, value in expected.items()
        )
    if isinstance(expected, list):  # `fields` của index vector: so theo `path`, bỏ qua thứ tự
        if not isinstance(actual, list):
            return False
        by_path = {item.get("path"): item for item in actual}
        return all(_covers(item, by_path.get(item["path"])) for item in expected)
    return expected == actual


async def index_states(coll: AsyncCollection, *, dims: int) -> list[IndexState]:
    cursor = await coll.list_search_indexes()
    stored = {raw["name"]: raw async for raw in cursor}
    states: list[IndexState] = []
    for name, model in _models(dims).items():
        raw = stored.get(name)
        if raw is None:
            states.append(IndexState(name, False, None, False, None))
            continue
        states.append(
            IndexState(
                name=name,
                exists=True,
                status=raw.get("status"),
                queryable=bool(raw.get("queryable")),
                matches=_covers(model.document["definition"], raw.get("latestDefinition")),
            )
        )
    return states


async def ensure_search_indexes(coll: AsyncCollection, *, dims: int) -> list[IndexState]:
    """Collection phải tồn tại trước (`KbStore.ensure_indexes`)."""
    models = _models(dims)
    for state in await index_states(coll, dims=dims):
        if not state.exists:
            await coll.create_search_index(models[state.name])
    return await index_states(coll, dims=dims)


async def wait_queryable(
    coll: AsyncCollection, *, dims: int, timeout_s: float, poll_s: float = 1.0
) -> bool:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_s
    while True:
        if all(s.queryable for s in await index_states(coll, dims=dims)):
            return True
        if loop.time() >= deadline:
            return False
        await asyncio.sleep(poll_s)
