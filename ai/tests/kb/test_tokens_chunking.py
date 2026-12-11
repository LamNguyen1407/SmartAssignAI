from pipelines.kb.chunking import ChunkContext, build_chunks, section_label
from pipelines.kb.tokens import estimate_tokens
from pipelines.readers import Unit


def test_estimate_tokens_rounds_up() -> None:
    assert estimate_tokens("a" * 10, 3.0) == 4
    assert estimate_tokens("", 3.0) == 0


CTX = ChunkContext(course_name="KTLT", assignment_title="Trạm sạc", version=2)
PATH = ("3. Nhiệm vụ", "3.2. Tính tiền")


def test_long_unit_splits_at_blank_lines_within_limit() -> None:
    paragraphs = ["x" * 1000 for _ in range(6)]
    unit = Unit("s1", None, PATH, "\n\n".join(paragraphs))
    chunks = build_chunks([unit], CTX, 2400)
    assert len(chunks) > 1
    assert all(len(c.text) <= 2400 for c in chunks)
    assert "\n\n".join(c.text for c in chunks) == unit.text


def test_code_block_is_never_split() -> None:
    code = "```cpp\n" + "\n\n".join(f"int f{i}();" + " " * 600 for i in range(5)) + "\n```"
    assert len(code) > 3000
    unit = Unit("s1", None, PATH, "intro\n\n" + code + "\n\nouttro")
    chunks = build_chunks([unit], CTX, 2400)
    assert any(code in c.text for c in chunks)
    assert "\n\n".join(c.text for c in chunks) == unit.text


def test_short_unit_is_one_chunk_with_context_note() -> None:
    unit = Unit("s7", None, PATH, "nội dung")
    (chunk,) = build_chunks([unit], CTX, 2400)
    assert chunk.context_note == "KTLT · Trạm sạc · phiên bản 2 · 3. Nhiệm vụ > 3.2. Tính tiền"
    assert (chunk.ref, chunk.page, chunk.section_path, chunk.text) == (
        "s7",
        None,
        PATH,
        "nội dung",
    )


def test_section_label_fallbacks() -> None:
    assert section_label(Unit("b4", None, (), "t")) == "đoạn 4"
    assert section_label(Unit("p3", 3, (), "t")) == "trang 3"
    assert section_label(Unit("s1", None, ("A", "B"), "t")) == "A > B"
