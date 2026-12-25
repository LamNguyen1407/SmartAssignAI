"""Kho tri thức: trang, chunk và con trỏ lượt hiệu lực của từng tài liệu (MongoDB)."""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE

FAQ_ANSWER_MARK = "\n\nĐáp: "


def faq_page_text(question: str, answer: str) -> str:
    """Văn bản một mục FAQ (K16). Câu hỏi thành một dòng nên không giả được dấu phần đáp."""
    return "Hỏi: " + " ".join(question.split()) + FAQ_ANSWER_MARK + answer.strip()


def faq_answer_text(page_text: str) -> str:
    """Phần lời của giảng viên trong trang do `faq_page_text` dựng."""
    return page_text.partition(FAQ_ANSWER_MARK)[2]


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
    embedding_recipe: int
    run_id: str


@dataclass(frozen=True)
class StaleChunk:
    chunk_id: ObjectId
    context_note: str
    text: str
    embedding_model: str | None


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
    kind: str = "spec"


@dataclass(frozen=True)
class FaqUnit:
    document: KbDocument
    page: KbPage


def _stale(model: str) -> dict[str, Any]:
    """Chunk nhúng theo công thức cũ (kể cả chưa có số công thức) hoặc bằng model khác `model`."""
    return {
        "$or": [
            {"embeddingRecipe": {"$not": {"$gte": EMBEDDING_RECIPE}}},
            {"embeddingModel": {"$ne": model}},
        ]
    }


def _doc_fields(doc: KbDocument) -> dict[str, Any]:
    return {
        "assignmentId": doc.assignment_id,
        "courseId": doc.course_id,
        "version": doc.version,
        "format": doc.format,
        "activeRunId": doc.active_run_id,
        "specTokens": doc.spec_tokens,
        "unitCount": doc.unit_count,
        "kind": doc.kind,
        "updatedAt": datetime.now(UTC),
    }


def _to_document(raw: dict[str, Any]) -> KbDocument:
    return KbDocument(
        document_id=raw["_id"],
        assignment_id=raw["assignmentId"],
        course_id=raw["courseId"],
        version=raw["version"],
        format=raw["format"],
        active_run_id=raw["activeRunId"],
        spec_tokens=raw["specTokens"],
        unit_count=raw["unitCount"],
        kind=raw.get("kind", "spec"),  # bản ghi của M1 chưa có `kind`
    )


def _to_page(raw: dict[str, Any]) -> KbPage:
    return KbPage(
        document_id=raw["documentId"],
        run_id=raw["ingestRunId"],
        order=raw["order"],
        ref=raw["ref"],
        page=raw["page"],
        section_path=tuple(raw["sectionPath"]),
        section_no=raw["sectionNo"],
        text=raw["text"],
    )


class KbStore:
    def __init__(self, db: AsyncDatabase) -> None:
        self._pages = db["kbpages"]
        self._chunks = db["kbchunks"]
        self._docs = db["kbdocuments"]

    async def ensure_indexes(self) -> None:
        await self._pages.create_index([("documentId", 1), ("ingestRunId", 1), ("order", 1)])
        await self._chunks.create_index([("documentId", 1), ("ingestRunId", 1)])
        await self._docs.create_index([("assignmentId", 1), ("kind", 1), ("version", 1)])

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
                    "embeddingRecipe": c.embedding_recipe,
                    "ingestRunId": c.run_id,
                }
                for c in chunks
            ]
        )

    async def count_chunks(self, document_id: str, run_id: str, model: str) -> tuple[int, int]:
        """Số chunk của lượt và số chunk phải nhúng lại để cả lượt cùng dùng `model`."""
        flt = {"documentId": document_id, "ingestRunId": run_id}
        return (
            await self._chunks.count_documents(flt),
            await self._chunks.count_documents({**flt, **_stale(model)}),
        )

    async def stale_chunks(
        self, document_id: str, run_id: str, model: str, limit: int
    ) -> list[StaleChunk]:
        cursor = (
            self._chunks.find(
                {"documentId": document_id, "ingestRunId": run_id, **_stale(model)},
                {"contextNote": 1, "text": 1, "embeddingModel": 1},
            )
            .sort("_id", 1)
            .limit(limit)
        )
        return [
            StaleChunk(raw["_id"], raw["contextNote"], raw["text"], raw.get("embeddingModel"))
            async for raw in cursor
        ]

    async def set_embedding(
        self, chunk_id: ObjectId, vector: list[float], model: str, recipe: int
    ) -> bool:
        """`False` khi chunk không còn cũ (tiến trình khác đã nhúng) hoặc lượt của nó đã bị xoá."""
        res = await self._chunks.update_one(
            {"_id": chunk_id, **_stale(model)},
            {"$set": {"embedding": vector, "embeddingModel": model, "embeddingRecipe": recipe}},
        )
        return res.matched_count == 1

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

    async def delete_orphan_runs(self, busy: Collection[str], older_than: timedelta) -> int:
        """Xoá các lượt nạp dở mà worker chết giữa chừng để lại; trả số lượt đã xoá.

        Bỏ qua tài liệu trong `busy` và lượt trẻ hơn `older_than`. Lượt hiệu lực còn trẻ thì giữ cả
        lượt trước nó: job vừa đổi con trỏ mà hỏng ở bước sau sẽ trả con trỏ về lượt đó.
        """
        runs: set[tuple[str, str]] = set()
        for coll in (self._pages, self._chunks):
            group = {"_id": {"documentId": "$documentId", "runId": "$ingestRunId"}}
            cursor = await coll.aggregate([{"$group": group}])
            async for raw in cursor:
                document_id, run_id = raw["_id"].get("documentId"), raw["_id"].get("runId")
                if document_id and run_id:  # bản ghi hỏng thiếu field: để nguyên
                    runs.add((document_id, run_id))
        cutoff = datetime.now(UTC) - older_than

        def is_old(run_id: str) -> bool:
            return ObjectId.is_valid(run_id) and ObjectId(run_id).generation_time < cutoff

        deleted = 0
        for document_id, run_id in sorted(runs):
            if document_id in busy or not is_old(run_id):
                continue
            document = await self.get_document(document_id)
            if document is not None and (
                document.active_run_id == run_id or not is_old(document.active_run_id)
            ):
                continue
            await self.delete_run(document_id, run_id)
            deleted += 1
        return deleted

    async def get_document(self, document_id: str) -> KbDocument | None:
        raw = await self._docs.find_one({"_id": document_id})
        return _to_document(raw) if raw else None

    async def spec_document_ids(self) -> list[str]:
        # bản ghi của M1 chưa có `kind`; FAQ được nạp nguyên văn, không qua tìm vector
        cursor = self._docs.find({"kind": {"$ne": "faq"}}, {"_id": 1}).sort("_id", 1)
        return [raw["_id"] async for raw in cursor]

    async def load_active_pages(self, document_id: str) -> list[KbPage]:
        doc = await self._docs.find_one({"_id": document_id}, {"activeRunId": 1})
        if doc is None:
            return []
        cursor = self._pages.find(
            {"documentId": document_id, "ingestRunId": doc["activeRunId"]}
        ).sort("order", 1)
        return [_to_page(raw) async for raw in cursor]

    async def load_active_faq_units(self, assignment_id: str, max_version: int) -> list[FaqUnit]:
        """FAQ của bài áp dụng cho phiên bản đề `max_version`, xếp theo số thứ tự mục."""
        flt = {"assignmentId": assignment_id, "kind": "faq", "version": {"$lte": max_version}}
        docs = {raw["_id"]: _to_document(raw) async for raw in self._docs.find(flt)}
        if not docs:
            return []
        cursor = self._pages.find({"documentId": {"$in": list(docs)}})
        units = [FaqUnit(docs[raw["documentId"]], _to_page(raw)) async for raw in cursor]
        active = [u for u in units if u.page.run_id == u.document.active_run_id]
        return sorted(active, key=lambda u: int(u.page.ref.removeprefix("f")))

    async def delete_document(self, document_id: str) -> None:
        await self._docs.delete_one({"_id": document_id})
        await self._pages.delete_many({"documentId": document_id})
        await self._chunks.delete_many({"documentId": document_id})
