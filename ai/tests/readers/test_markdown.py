import pickle
import re
import unicodedata
from pathlib import Path

import pytest

from pipelines.readers.markdown import split_markdown
from pipelines.readers.types import ReaderError, ReaderLimits, ReadWarning

SPEC = Path(__file__).resolve().parents[2] / "evaluation" / "fixtures" / "sample-spec" / "spec.md"


def test_atx_sections_keep_heading_stack():
    result = split_markdown("# T\n\nmở đầu\n\n## 1. A\nx\n### 1.1. B\ny\n## 2. C\nz")
    assert tuple(u.ref for u in result.units) == ("s1", "s2", "s3", "s4")
    assert result.units[2].section_path == ("T", "1. A", "1.1. B")
    assert result.units[0].section_path == ("T",)
    assert "mở đầu" in result.units[0].text
    assert all(u.page is None for u in result.units)


def test_skipped_heading_levels_do_not_leave_phantom_ancestors():
    result = split_markdown("## A\nx\n### B\ny\n## C\nz\n#### D\nw")
    assert [u.section_path for u in result.units] == [
        ("A",),
        ("A", "B"),
        ("C",),
        ("C", "D"),
    ]


def test_text_before_first_heading_is_its_own_unit():
    result = split_markdown("lời mở đầu\n\n# T\nx")
    assert result.units[0].section_path == ()
    assert result.units[0].ref == "s1"
    assert result.units[1].section_path == ("T",)


def test_hash_lines_inside_fence_are_not_headings():
    text = "```cpp\n#include <string>\n# define X\n```"
    result = split_markdown(text)
    assert len(result.units) == 1
    assert result.units[0].text == text
    assert result.units[0].section_path == ()


def test_tilde_fence_needs_matching_close():
    text = "# T\n\n~~~~\n# not heading\n~~~\n# still code\n~~~~\n\n## Real"
    result = split_markdown(text)
    assert [u.section_path[-1] for u in result.units] == ["T", "Real"]


def test_setext_headings():
    result = split_markdown("Tiêu đề lớn\n===========\nnội dung\n\nTiêu đề nhỏ\n---\nthêm")
    assert [u.section_path for u in result.units] == [
        ("Tiêu đề lớn",),
        ("Tiêu đề lớn", "Tiêu đề nhỏ"),
    ]
    assert "nội dung" in result.units[0].text


def test_crlf_and_bom_are_normalized():
    result = split_markdown("\ufeff# T\r\n\r\nx\r\n## A\r\ny")
    assert [u.section_path for u in result.units] == [("T",), ("T", "A")]
    assert "\r" not in "".join(u.text for u in result.units)
    assert not result.units[0].text.startswith("\ufeff")


def test_text_is_nfc_normalized():
    decomposed = unicodedata.normalize("NFD", "đồng")
    result = split_markdown(f"# {decomposed}\nx")
    assert result.units[0].section_path[0] == unicodedata.normalize("NFC", decomposed)


def test_txt_without_hash_uses_numbered_headings():
    text = "1. Giới thiệu\nmột\n\n2. Nhiệm vụ\nhai\n\n2.1. Nhiệm vụ 1\nba\n"
    result = split_markdown(text)
    assert result.units[-1].section_path == ("2. Nhiệm vụ", "2.1. Nhiệm vụ 1")
    assert [u.ref for u in result.units] == ["s1", "s2", "s3"]
    assert not result.warnings


def test_numbered_list_items_are_not_headings():
    text = (
        "1. Mở đầu\nx\n\n2. Hai\nx\n\n3. Ba\nx\n\n3.1. Xx\n"
        "1. Bỏ mọi dấu cách.\n2. Đổi chữ thường.\n3. Kiểm tra chuỗi:\n"
        "   - độ dài là 8;\n\nĐoạn văn kết thúc danh sách.\n\n3.2. Yy\nnội dung y\n"
    )
    result = split_markdown(text)
    assert [u.section_path[-1] for u in result.units] == [
        "1. Mở đầu",
        "2. Hai",
        "3. Ba",
        "3.1. Xx",
        "3.2. Yy",
    ]
    assert "3. Kiểm tra chuỗi:" in result.units[3].text


def test_no_headings_gives_blocks_and_warning():
    paragraphs = "\n\n".join(chr(ord("a") + i) * 900 for i in range(4))
    result = split_markdown(paragraphs)
    assert tuple(u.ref for u in result.units) == ("b1", "b2")
    assert all(u.section_path == () for u in result.units)
    assert ReadWarning("no_headings") in result.warnings


def test_counts_tables_and_images():
    text = (
        "# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n| c | d |\n| :--- | ---: |\n| 3 | 4 |\n\n"
        "![x](a.png) và ![y](b.png)\n"
    )
    result = split_markdown(text)
    assert ReadWarning("tables", 2) in result.warnings
    assert ReadWarning("images_skipped", 2) in result.warnings


def test_table_and_image_syntax_inside_fence_is_not_counted():
    text = "# T\n\n```\n| a | b |\n|---|---|\n![x](y)\n```\n"
    assert split_markdown(text).warnings == ()


def test_whitespace_only_is_empty_document():
    with pytest.raises(ReaderError) as err:
        split_markdown("  \n\t\r\n  ")
    assert err.value.code == "empty_document"


def test_limits():
    three = "# A\nx\n# B\ny\n# C\nz"
    with pytest.raises(ReaderError) as err:
        split_markdown(three, ReaderLimits(max_units=2))
    assert err.value.code == "limit_exceeded"
    with pytest.raises(ReaderError) as err:
        split_markdown(three, ReaderLimits(max_chars=10))
    assert err.value.code == "limit_exceeded"


def test_reader_error_is_picklable():
    restored = pickle.loads(pickle.dumps(ReaderError("encrypted", "x")))
    assert (restored.code, restored.detail) == ("encrypted", "x")


def test_sample_spec_md_sections():
    spec = SPEC.read_text(encoding="utf-8")
    result = split_markdown(spec)
    numbered = []
    in_fence = False
    for line in spec.splitlines():
        if line.startswith("```"):
            in_fence = not in_fence
        elif not in_fence and re.match(r"^#{1,6}\s+\d+(?:\.\d+)*\.?\s", line):
            numbered.append(re.sub(r"^#{1,6}\s+", "", line).strip())
    assert len(numbered) > 20
    last_elements = [u.section_path[-1] for u in result.units if u.section_path]
    for title in numbered:
        assert last_elements.count(title) == 1, title
    for unit in result.units:
        for element in unit.section_path:
            assert not element.startswith("#")
            assert "include <" not in element
            assert "define " not in element
    assert "5.3. Thư viện được include" in last_elements
    assert any("#include <string>" in u.text for u in result.units)
