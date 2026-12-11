"""Kho tri thức: trang, chunk và con trỏ lượt hiệu lực của từng tài liệu (MongoDB)."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError


@dataclass(frozen=True)
class KbPage:
    document_id: str
    run_id: str
    order: int
    ref: str
    page: int | None
    section_path: tuple[str, ...]
    section_no: str | None
    text: str


@dataclass(frozen=True)
class KbChunk:
    document_id: str
    assignment_id: str
    course_id: str
    kind: str
    version: int
    ref: str
    page: int | None
    section_path: tuple[str, ...]
    section_no: str | None
    text: str
    context_note: str
    embedding: list[float]
    embedding_model: str
    run_id: str


@dataclass(frozen=True)
class KbDocument:
    document_id: str
    assignment_id: str
    course_id: str
    version: int
    format: str
    active_run_id: str
    spec_tokens: int
    unit_count: int


def _doc_fields(doc: KbDocument) -> dict[str, Any]:
    return {
        "assignmentId": doc.assignment_id,
        "courseId": doc.course_id,
        "version": doc.version,
        "format": doc.format,
        "activeRunId": doc.active_run_id,
        "specTokens": doc.spec_tokens,
        "unitCount": doc.unit_count,
        "updatedAt": datetime.now(UTC),
    }


class KbStore:
    def __init__(self, db: AsyncDatabase) -> None:
        self._pages = db["kbpages"]
        self._chunks = db["kbchunks"]
        self._docs = db["kbdocuments"]

    async def ensure_indexes(self) -> None:
        await self._pages.create_index([("documentId", 1), ("ingestRunId", 1), ("order", 1)])
        await self._chunks.create_index([("documentId", 1), ("ingestRunId", 1)])

    async def insert_pages(self, pages: Sequence[KbPage]) -> None:
        if not pages:
            return
        await self._pages.insert_many(
            [
                {
                    "documentId": p.document_id,
                    "ingestRunId": p.run_id,
                    "order": p.order,
                    "ref": p.ref,
                    "page": p.page,
                    "sectionPath": list(p.section_path),
                    "sectionNo": p.section_no,
                    "text": p.text,
                }
                for p in pages
            ]
        )

    async def insert_chunks(self, chunks: Sequence[KbChunk]) -> None:
        if not chunks:
            return
        await self._chunks.insert_many(
            [
                {
                    "documentId": c.document_id,
                    "assignmentId": c.assignment_id,
                    "courseId": c.course_id,
                    "kind": c.kind,
                    "version": c.version,
                    "ref": c.ref,
                    "page": c.page,
                    "sectionPath": list(c.section_path),
                    "sectionNo": c.section_no,
                    "text": c.text,
                    "contextNote": c.context_note,
                    "embedding": c.embedding,
                    "embeddingModel": c.embedding_model,
                    "ingestRunId": c.run_id,
                }
                for c in chunks
            ]
        )

    async def activate(self, doc: KbDocument, *, expected_run_id: str | None) -> bool:
        """Compare-and-set: chỉ đổi lượt hiệu lực khi nó vẫn là lượt worker đã thấy."""
        fields = _doc_fields(doc)
        if expected_run_id is None:
            try:
                await self._docs.insert_one({"_id": doc.document_id, **fields})
            except DuplicateKeyError:
                return False
            return True
        res = await self._docs.update_one(
            {"_id": doc.document_id, "activeRunId": expected_run_id}, {"$set": fields}
        )
        return res.matched_count == 1

    async def restore_active(self, document_id: str, run_id: str, prev: KbDocument | None) -> None:
        """Trả con trỏ về `prev` nhưng chỉ khi nó vẫn đang chỉ vào `run_id`."""
        flt = {"_id": document_id, "activeRunId": run_id}
        if prev is None:
            await self._docs.delete_one(flt)
        else:
            await self._docs.update_one(flt, {"$set": _doc_fields(prev)})

    async def delete_run(self, document_id: str, run_id: str) -> None:
        flt = {"documentId": document_id, "ingestRunId": run_id}
        await self._pages.delete_many(flt)
        await self._chunks.delete_many(flt)

    async def get_document(self, document_id: str) -> KbDocument | None:
        raw = await self._docs.find_one({"_id": document_id})
        if raw is None:
            return None
        return KbDocument(
            document_id=raw["_id"],
            assignment_id=raw["assignmentId"],
            course_id=raw["courseId"],
            version=raw["version"],
            format=raw["format"],
            active_run_id=raw["activeRunId"],
            spec_tokens=raw["specTokens"],
            unit_count=raw["unitCount"],
        )

    async def load_active_pages(self, document_id: str) -> list[KbPage]:
        doc = await self._docs.find_one({"_id": document_id}, {"activeRunId": 1})
        if doc is None:
            return []
        cursor = self._pages.find(
            {"documentId": document_id, "ingestRunId": doc["activeRunId"]}
        ).sort("order", 1)
        return [
            KbPage(
                document_id=raw["documentId"],
                run_id=raw["ingestRunId"],
                order=raw["order"],
                ref=raw["ref"],
                page=raw["page"],
                section_path=tuple(raw["sectionPath"]),
                section_no=raw["sectionNo"],
                text=raw["text"],
            )
            async for raw in cursor
        ]

    async def delete_document(self, document_id: str) -> None:
        await self._docs.delete_one({"_id": document_id})
        await self._pages.delete_many({"documentId": document_id})
        await self._chunks.delete_many({"documentId": document_id})
