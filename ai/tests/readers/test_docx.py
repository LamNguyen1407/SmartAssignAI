import io
import re
import struct
import zipfile
from pathlib import Path

import pytest
from builders import make_docx
from docx import Document

from evaluation.coverage import normalize_text
from pipelines.readers.docx import docx_to_markdown, read_docx
from pipelines.readers.types import DEFAULT_LIMITS, ReaderError, ReaderLimits, ReadWarning

SAMPLE = Path(__file__).resolve().parents[2] / "evaluation" / "fixtures" / "sample-spec"
MIB = 1024 * 1024


def save(document) -> bytes:
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()


def error_code(data: bytes, limits: ReaderLimits = DEFAULT_LIMITS) -> str:
    with pytest.raises(ReaderError) as err:
        read_docx(data, limits)
    return err.value.code


def zip_with_member(name: str, content_chunks: int, compression: int) -> bytes:
    """Gói DOCX hợp lệ nhưng `name` bị thay bằng `content_chunks` MiB số 0."""
    base = zipfile.ZipFile(io.BytesIO(make_docx([("p", "x")])))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for info in base.infolist():
            if info.filename != name:
                z.writestr(info.filename, base.read(info.filename))
        bomb = zipfile.ZipInfo(name)
        bomb.compress_type = compression
        with z.open(bomb, "w") as member:
            for _ in range(content_chunks):
                member.write(b"\0" * MIB)
    return out.getvalue()


def forge_declared_size(data: bytes, name: str, size: int) -> bytes:
    """Sửa kích thước giải nén khai báo của `name` ở local header và central directory."""
    patched = bytearray(data)
    info = zipfile.ZipFile(io.BytesIO(data)).getinfo(name)
    struct.pack_into("<I", patched, info.header_offset + 22, size)
    needle = b"PK\x01\x02"
    position = patched.find(needle)
    while position != -1:
        name_len = struct.unpack_from("<H", patched, position + 28)[0]
        if bytes(patched[position + 46 : position + 46 + name_len]) == name.encode():
            struct.pack_into("<I", patched, position + 24, size)
        position = patched.find(needle, position + 1)
    return bytes(patched)


def test_markdown_has_headings_table_and_code_fence():
    data = make_docx(
        [
            ("h1", "1. Gioi thieu"),
            ("p", "Doan van mot."),
            ("h2", "1.1. Chi tiet"),
            ("table", "a|b|c\n1|2|3\n4|5|6"),
            ("code", "int x = 1;"),
            ("code", "return x;"),
            ("code", "// het"),
        ]
    )
    markdown, warnings = docx_to_markdown(data, DEFAULT_LIMITS)
    assert "## 1. Gioi thieu" in markdown
    assert "### 1.1. Chi tiet" in markdown
    table_lines = [ln for ln in markdown.split("\n") if ln.startswith("|")]
    assert len(table_lines) == 4  # header, separator, 2 data rows
    assert "| 1 | 2 | 3 |" in table_lines
    assert "```\nint x = 1;\nreturn x;\n// het\n```" in markdown
    assert warnings == []


def test_read_docx_section_paths():
    data = make_docx(
        [("h1", "1. Muc"), ("p", "van ban"), ("h2", "1.1. Con"), ("p", "them"), ("h1", "2. Hai")]
    )
    result = read_docx(data, DEFAULT_LIMITS)
    assert [u.section_path for u in result.units] == [
        ("1. Muc",),
        ("1. Muc", "1.1. Con"),
        ("2. Hai",),
    ]


def test_blank_paragraph_inside_code_block_keeps_one_fence():
    document = Document()
    for text in ("a = 1", "", "b = 2"):
        paragraph = document.add_paragraph()
        paragraph.add_run(text).font.name = "Consolas"
    markdown, _ = docx_to_markdown(save(document), DEFAULT_LIMITS)
    assert markdown.count("```") == 2
    assert "a = 1\n\nb = 2" in markdown


def test_bold_only_document_has_no_headings():
    document = Document()
    for text in ("Phan mot", "Noi dung mot", "Phan hai", "Noi dung hai"):
        document.add_paragraph().add_run(text).bold = True
    result = read_docx(save(document), DEFAULT_LIMITS)
    assert ReadWarning("no_headings") in result.warnings
    assert result.units[0].ref == "b1"


def test_list_paragraphs_keep_their_markers():
    document = Document()
    document.add_heading("Muc", 1)
    document.add_paragraph("mot", style="List Number")
    document.add_paragraph("hai", style="List Bullet")
    markdown, _ = docx_to_markdown(save(document), DEFAULT_LIMITS)
    assert "1. mot" in markdown
    assert "- hai" in markdown


def test_localized_heading_styles_are_found_through_outline_level():
    document = Document()
    style = document.styles["Heading 1"]
    style.name = "Tieu de 1"
    style.element.set(
        "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}styleId", "Tiu1"
    )
    document.add_paragraph("Chuong mot", style="Tieu de 1")
    markdown, _ = docx_to_markdown(save(document), DEFAULT_LIMITS)
    assert markdown.startswith("## Chuong mot")


def test_images_are_counted_across_the_body():
    document = Document()
    document.add_paragraph("van ban")
    buffer = io.BytesIO()
    # a 1x1 PNG
    buffer.write(
        bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944"
            "415478da63f8cfc0f01f0005000201a5f645400000000049454e44ae426082"
        )
    )
    buffer.seek(0)
    document.add_picture(buffer)
    table = document.add_table(rows=1, cols=1)
    buffer.seek(0)
    table.cell(0, 0).paragraphs[0].add_run().add_picture(buffer)
    _, warnings = docx_to_markdown(save(document), DEFAULT_LIMITS)
    assert ReadWarning("images_skipped", 2) in warnings


def test_zip_without_document_xml_is_parse_failed():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("hello.txt", "hi")
    assert error_code(out.getvalue()) == "parse_failed"


def test_not_a_zip_is_parse_failed():
    assert error_code(b"plain text, not a docx") == "parse_failed"


def test_honest_60_mib_entry_is_limit_exceeded():
    data = zip_with_member("word/media/x.bin", 60, zipfile.ZIP_DEFLATED)
    assert error_code(data) == "limit_exceeded"


def test_too_many_entries_is_limit_exceeded():
    base = zipfile.ZipFile(io.BytesIO(make_docx([("p", "x")])))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for info in base.infolist():
            z.writestr(info.filename, base.read(info.filename))
        for n in range(30):
            z.writestr(f"extra/{n}.txt", "x")
    assert error_code(out.getvalue(), ReaderLimits(docx_max_entries=20)) == "limit_exceeded"


def test_deflate_bomb_with_forged_small_size_is_limit_exceeded():
    data = zip_with_member("word/document.xml", 64, zipfile.ZIP_DEFLATED)
    forged = forge_declared_size(data, "word/document.xml", 1000)
    assert sum(i.file_size for i in zipfile.ZipFile(io.BytesIO(forged)).infolist()) < 52_428_800
    assert error_code(forged) == "limit_exceeded"


def test_bzip2_entry_is_rejected_before_python_docx():
    data = zip_with_member("word/document.xml", 64, zipfile.ZIP_BZIP2)
    forged = forge_declared_size(data, "word/document.xml", 1000)
    assert error_code(forged) == "parse_failed"


def test_malformed_xml_is_parse_failed_not_a_crash():
    base = zipfile.ZipFile(io.BytesIO(make_docx([("p", "x")])))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for info in base.infolist():
            content = b"<w:document" if info.filename == "word/document.xml" else base.read(info)
            z.writestr(info.filename, content)
    assert error_code(out.getvalue()) == "parse_failed"


def test_sample_docx_headings_match_spec_md():
    spec = (SAMPLE / "spec.md").read_text(encoding="utf-8")
    expected = set()
    in_fence = False
    for line in spec.split("\n"):
        if line.startswith("```"):
            in_fence = not in_fence
        elif not in_fence and (m := re.match(r"^#{1,6}\s+(\d{1,2}(?:\.\d{1,2})*\.?\s.*)$", line)):
            expected.add(normalize_text(m.group(1)))
    result = read_docx((SAMPLE / "spec.docx").read_bytes(), DEFAULT_LIMITS)
    got = {
        normalize_text(u.section_path[-1])
        for u in result.units
        if u.section_path and re.match(r"^\d", u.section_path[-1])
    }
    assert got == expected
    assert len(expected) > 20


def test_memory_error_opening_document_is_limit_exceeded(monkeypatch):
    def boom(*args, **kwargs):
        raise MemoryError

    monkeypatch.setattr("pipelines.readers.docx.Document", boom)
    with pytest.raises(ReaderError) as err:
        read_docx(make_docx([("h1", "Tieu de")]), DEFAULT_LIMITS)
    assert (err.value.code, err.value.detail) == ("limit_exceeded", "memory")


def test_memory_error_while_walking_document_is_limit_exceeded(monkeypatch):
    def boom(self):
        raise MemoryError

    monkeypatch.setattr("docx.document.Document.iter_inner_content", boom)
    with pytest.raises(ReaderError) as err:
        read_docx(make_docx([("h1", "Tieu de")]), DEFAULT_LIMITS)
    assert (err.value.code, err.value.detail) == ("limit_exceeded", "memory")
