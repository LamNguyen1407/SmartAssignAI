"""Boundary tìm chunk trên MongoDB Atlas: `$vectorSearch` và `$search`, mỗi nhánh một truy vấn."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from pymongo.asynchronous.collection import AsyncCollection
from pymongo.errors import PyMongoError

from pipelines.kb.store import KbDocument
from pipelines.retrieval.indexes import EMBEDDING_DIMS, TEXT_INDEX, VECTOR_INDEX, index_states


@dataclass(frozen=True)
class ChunkHit:
    chunk_id: str
    ref: str
    page: int | None
    section_path: tuple[str, ...]
    score: float


class SearchUnavailable(Exception):
    """`reason` là `index_not_ready` hoặc `search_failed`."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def chunk_filter(doc: KbDocument) -> dict[str, str]:
    """Chỉ lượt hiệu lực: lúc nạp lại, chunk của hai lượt cùng tồn tại (M2a-3)."""
    return {"documentId": doc.document_id, "ingestRunId": doc.active_run_id}


class ChunkSearch(Protocol):
    async def ready(self) -> bool: ...

    async def vector(
        self, query_vector: Sequence[float], flt: Mapping[str, str], k: int
    ) -> list[ChunkHit]: ...

    async def text(self, query: str, flt: Mapping[str, str], k: int) -> list[ChunkHit]: ...

    async def embedding_models(self, flt: Mapping[str, str]) -> set[str]: ...

    async def embedding_recipe(self, flt: Mapping[str, str]) -> int | None: ...


class AtlasChunkSearch:
    def __init__(
        self, coll: AsyncCollection, *, num_candidates: int, dims: int = EMBEDDING_DIMS
    ) -> None:
        self._coll = coll
        self._num_candidates = num_candidates
        self._dims = dims
        self._ready = False

    async def ready(self) -> bool:
        if not self._ready:
            try:
                states = await index_states(self._coll, dims=self._dims)
            except PyMongoError as err:
                raise SearchUnavailable("search_failed") from err
            self._ready = all(s.queryable for s in states)
        return self._ready

    async def vector(
        self, query_vector: Sequence[float], flt: Mapping[str, str], k: int
    ) -> list[ChunkHit]:
        stage = {
            "$vectorSearch": {
                "index": VECTOR_INDEX,
                "path": "embedding",
                "queryVector": list(query_vector),
                "numCandidates": max(self._num_candidates, k),
                "limit": k,
                "filter": {"$and": [{f: {"$eq": v}} for f, v in flt.items()]},
            }
        }
        return await self._hits([stage], "vectorSearchScore")

    async def text(self, query: str, flt: Mapping[str, str], k: int) -> list[ChunkHit]:
        if not query.strip():
            return []
        stage = {
            "$search": {
                "index": TEXT_INDEX,
                "compound": {
                    "must": [{"text": {"query": query, "path": ["text", "contextNote"]}}],
                    "filter": [{"equals": {"path": f, "value": v}} for f, v in flt.items()],
                },
            }
        }
        return await self._hits([stage, {"$limit": k}], "searchScore")

    async def embedding_models(self, flt: Mapping[str, str]) -> set[str]:
        """Mọi model của các chunk khớp: nhúng lại dở dang có thể để một lượt mang hai model."""
        try:
            return set(await self._coll.distinct("embeddingModel", dict(flt)))
        except PyMongoError as err:
            raise SearchUnavailable("search_failed") from err

    async def embedding_recipe(self, flt: Mapping[str, str]) -> int | None:
        """Số nhỏ nhất trong các chunk khớp: một chunk cũ là đủ để kết quả tìm lệch."""
        oldest = {"$min": {"$ifNull": ["$embeddingRecipe", 0]}}
        try:
            cursor = await self._coll.aggregate(
                [{"$match": dict(flt)}, {"$group": {"_id": None, "oldest": oldest}}]
            )
            rows = await cursor.to_list()
        except PyMongoError as err:
            raise SearchUnavailable("search_failed") from err
        return rows[0]["oldest"] if rows else None

    async def _hits(self, stages: list[dict[str, Any]], score_meta: str) -> list[ChunkHit]:
        project = {
            "$project": {"ref": 1, "page": 1, "sectionPath": 1, "score": {"$meta": score_meta}}
        }
        try:
            cursor = await self._coll.aggregate([*stages, project])
            rows = await cursor.to_list()
        except PyMongoError as err:
            raise SearchUnavailable("search_failed") from err
        return [
            ChunkHit(
                chunk_id=str(raw["_id"]),
                ref=raw["ref"],
                page=raw["page"],
                section_path=tuple(raw["sectionPath"]),
                score=raw["score"],
            )
            for raw in rows
        ]
