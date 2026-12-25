import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId

from pipelines.kb.store import KbChunk, KbDocument, KbPage, KbStore
from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE

DOC = "665f00000000000000000101"
pytestmark = [pytest.mark.mongo, pytest.mark.anyio]


def _page(run: str, order: int, section_no: str | None = "1") -> KbPage:
    return KbPage(
        document_id=DOC,
        run_id=run,
        order=order,
        ref=f"s{order}",
        page=None,
        section_path=("1. A",),
        section_no=section_no,
        text=f"{run}-{order}",
    )


def _chunk(run: str, order: int) -> KbChunk:
    return KbChunk(
        document_id=DOC,
        assignment_id="665f00000000000000000201",
        course_id="665f00000000000000000301",
        kind="spec",
        version=1,
        ref=f"s{order}",
        page=None,
        section_path=("1. A",),
        section_no=None,
        text="t",
        context_note="n",
        embedding=[0.1, 0.2],
        embedding_model="m",
        embedding_recipe=EMBEDDING_RECIPE,
        run_id=run,
    )


def _doc(run: str, version: int = 1) -> KbDocument:
    return KbDocument(
        document_id=DOC,
        assignment_id="665f00000000000000000201",
        course_id="665f00000000000000000301",
        version=version,
        format="md",
        active_run_id=run,
        spec_tokens=10,
        unit_count=2,
    )


async def test_runs_switch_atomically_and_restore(db) -> None:
    kb = KbStore(db)
    await kb.ensure_indexes()
    await kb.ensure_indexes()
    assert await kb.load_active_pages(DOC) == []

    await kb.insert_pages([_page("A", 2), _page("A", 1, None)])
    await kb.insert_chunks([_chunk("A", 1)])
    doc_a = _doc("A")
    assert await kb.activate(doc_a, expected_run_id=None) is True
    pages = await kb.load_active_pages(DOC)
    assert [p.order for p in pages] == [1, 2]
    assert pages[0].section_no is None and pages[1].section_no == "1"
    assert await kb.activate(_doc("A2"), expected_run_id=None) is False

    await kb.insert_pages([_page("B", 1)])
    await kb.insert_chunks([_chunk("B", 1)])
    assert {p.run_id for p in await kb.load_active_pages(DOC)} == {"A"}
    doc_b = _doc("B", version=2)
    assert await kb.activate(doc_b, expected_run_id="khác") is False
    assert {p.run_id for p in await kb.load_active_pages(DOC)} == {"A"}
    assert await kb.activate(doc_b, expected_run_id="A") is True
    await kb.delete_run(DOC, "A")
    assert {p.run_id for p in await kb.load_active_pages(DOC)} == {"B"}
    assert await db.kbchunks.count_documents({"ingestRunId": "A"}) == 0
    assert await db.kbchunks.count_documents({"ingestRunId": "B"}) == 1

    await kb.restore_active(DOC, "B", doc_a)
    current = await kb.get_document(DOC)
    assert current is not None and current.active_run_id == "A" and current.version == 1

    await kb.restore_active(DOC, "lượt-không-hiệu-lực", None)
    current = await kb.get_document(DOC)
    assert current is not None and current.active_run_id == "A"
    await kb.restore_active(DOC, "A", None)
    assert await kb.get_document(DOC) is None


async def test_chunk_has_all_spec_keys(db) -> None:
    kb = KbStore(db)
    await kb.insert_chunks([_chunk("A", 1)])
    raw = await db.kbchunks.find_one({"documentId": DOC})
    assert raw is not None
    expected = {
        "documentId", "assignmentId", "courseId", "kind", "version", "ref", "page",
        "sectionPath", "text", "contextNote", "embedding", "embeddingModel", "ingestRunId",
        "sectionNo",
    }  # fmt: skip
    assert expected <= set(raw)
    assert raw["page"] is None and raw["sectionNo"] is None


async def test_chunks_carry_the_recipe(db) -> None:
    await KbStore(db).insert_chunks([_chunk("A", 1)])
    raw = await db.kbchunks.find_one({"documentId": DOC})
    assert raw["embeddingRecipe"] == EMBEDDING_RECIPE == 2


async def test_delete_document_is_idempotent(db) -> None:
    kb = KbStore(db)
    await kb.insert_pages([_page("A", 1)])
    await kb.insert_chunks([_chunk("A", 1)])
    await kb.activate(_doc("A"), expected_run_id=None)
    await kb.delete_document(DOC)
    await kb.delete_document(DOC)
    assert await kb.get_document(DOC) is None
    assert await db.kbpages.count_documents({}) == 0
    assert await db.kbchunks.count_documents({}) == 0


ASSIGNMENT = "665f00000000000000000201"


async def _seed_faq(
    kb: KbStore, seq: int, version: int, assignment_id: str = ASSIGNMENT, *, page: bool = True
) -> str:
    document_id = f"{assignment_id[:-4]}{seq:04d}"
    doc = replace(
        _doc("F", version),
        document_id=document_id,
        assignment_id=assignment_id,
        format="faq",
        kind="faq",
        unit_count=1,
    )
    if page:
        faq_page = replace(
            _page("F", 0, None),
            document_id=document_id,
            ref=f"f{seq}",
            section_path=(f"FAQ {seq}",),
        )
        # lượt cũ chưa dọn: không được trả ra
        await kb.insert_pages([faq_page, replace(faq_page, run_id="F-cu")])
    assert await kb.activate(doc, expected_run_id=None)
    return document_id


async def test_document_kind_defaults_to_spec(db) -> None:
    kb = KbStore(db)
    await kb.activate(_doc("A"), expected_run_id=None)
    raw = await db.kbdocuments.find_one({"_id": DOC})
    assert raw is not None and raw["kind"] == "spec"
    await db.kbdocuments.update_one({"_id": DOC}, {"$unset": {"kind": ""}})  # bản ghi của M1
    doc = await kb.get_document(DOC)
    assert doc is not None and doc.kind == "spec"


async def test_load_active_faq_units_filters(db) -> None:
    kb = KbStore(db)
    await kb.ensure_indexes()
    f1 = await _seed_faq(kb, 1, 1)
    await _seed_faq(kb, 10, 1)
    await _seed_faq(kb, 2, 2)
    await _seed_faq(kb, 3, 1, page=False)
    await _seed_faq(kb, 4, 1, "665f00000000000000009999")
    await kb.insert_pages([_page("A", 1)])
    await kb.activate(_doc("A"), expected_run_id=None)

    units = await kb.load_active_faq_units(ASSIGNMENT, 1)
    assert [u.page.ref for u in units] == ["f1", "f10"]
    assert units[0].document == await kb.get_document(f1)
    assert units[0].document.kind == "faq" and units[0].page.run_id == "F"
    newer = await kb.load_active_faq_units(ASSIGNMENT, 2)
    assert [u.page.ref for u in newer] == ["f1", "f2", "f10"]


async def test_deleted_faq_not_loaded(db) -> None:
    kb = KbStore(db)
    document_id = await _seed_faq(kb, 1, 1)
    await kb.delete_document(document_id)
    assert await kb.load_active_faq_units(ASSIGNMENT, 1) == []


def _run_id(days_old: float) -> str:
    """`ObjectId` như của `run_ingestion`, tạo cách đây `days_old` ngày."""
    created = datetime.now(UTC) - timedelta(days=days_old)
    return str(ObjectId.from_datetime(created))[:8] + uuid.uuid4().hex[:16]


async def _add_run(kb: KbStore, document_id: str, run: str) -> None:
    await kb.insert_pages([replace(_page(run, 1), document_id=document_id)])
    await kb.insert_chunks([replace(_chunk(run, 1), document_id=document_id)])


async def _stored_runs(db) -> list[set[str]]:
    return [set(await db[name].distinct("ingestRunId")) for name in ("kbpages", "kbchunks")]


WEEK = timedelta(days=7)


async def test_orphan_runs_are_removed_and_active_kept(db) -> None:
    kb = KbStore(db)
    active, orphan, recent = _run_id(30), _run_id(8), _run_id(1)
    for run in (active, orphan, recent):
        await _add_run(kb, DOC, run)
    assert await kb.activate(_doc(active), expected_run_id=None)
    busy = "665f00000000000000000102"
    busy_run = _run_id(8)
    await _add_run(kb, busy, busy_run)

    assert await kb.delete_orphan_runs({busy}, WEEK) == 1
    assert await _stored_runs(db) == [{active, recent, busy_run}] * 2
    assert await kb.delete_orphan_runs({busy}, WEEK) == 0

    # tài liệu không còn trong `kbdocuments` và không có job
    assert await kb.delete_orphan_runs(set(), WEEK) == 1
    assert await _stored_runs(db) == [{active, recent}] * 2


async def test_run_left_in_one_collection_is_removed(db) -> None:
    kb = KbStore(db)
    await kb.insert_pages([_page(_run_id(8), 1)])  # worker chết giữa ghi trang và ghi chunk
    assert await kb.delete_orphan_runs(set(), WEEK) == 1
    assert await _stored_runs(db) == [set(), set()]


async def test_previous_run_of_a_fresh_activation_is_kept(db) -> None:
    """Job nạp lại đã đổi con trỏ nhưng chưa xong: hỏng thì `restore_active` cần lượt trước."""
    kb = KbStore(db)
    previous, fresh = _run_id(30), _run_id(0)
    for run in (previous, fresh):
        await _add_run(kb, DOC, run)
    assert await kb.activate(_doc(previous), expected_run_id=None)
    assert await kb.activate(_doc(fresh), expected_run_id=previous)
    assert await kb.delete_orphan_runs(set(), WEEK) == 0
    await kb.restore_active(DOC, fresh, _doc(previous))
    assert len(await kb.load_active_pages(DOC)) == 1


async def test_row_without_a_run_does_not_stop_the_cleanup(db) -> None:
    await db.kbchunks.insert_one({"documentId": DOC})
    kb = KbStore(db)
    await _add_run(kb, DOC, _run_id(8))
    assert await kb.delete_orphan_runs(set(), WEEK) == 1
    assert await db.kbchunks.count_documents({}) == 1


async def test_run_without_a_readable_age_is_kept(db) -> None:
    kb = KbStore(db)
    await _add_run(kb, DOC, "run-1")
    assert await kb.delete_orphan_runs(set(), WEEK) == 0
