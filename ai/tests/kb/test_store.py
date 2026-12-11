import pytest

from pipelines.kb.store import KbChunk, KbDocument, KbPage, KbStore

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
