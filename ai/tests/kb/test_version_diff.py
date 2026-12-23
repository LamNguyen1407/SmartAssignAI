from pathlib import Path

import pytest
from answer_fixtures import SAMPLE_SPEC
from version_fixtures import pages_of, replace_once, sample_v10, sample_v11

from pipelines.kb import version_diff
from pipelines.kb.store import KbPage
from pipelines.kb.version_diff import (
    DiffOp,
    SectionChange,
    VersionDiff,
    diff_tokens,
    diff_versions,
    section_key,
    to_json,
    to_sections,
)
from pipelines.readers import ReaderLimits
from tests.readers.builders import make_docx, make_pdf

LIMITS = ReaderLimits()
H1 = "t:bài tập lớn kỹ thuật lập trình: trạm sạc xe điện (phiên bản {})"


def md(text: str, document_id: str = "A") -> list[KbPage]:
    return pages_of("md", text.encode(), document_id)


def diff(old: list[KbPage], new: list[KbPage], **overrides: object) -> VersionDiff:
    options: dict = {"title_cutoff": 0.8, "max_sections": 40, "max_section_chars": 6000}
    return diff_versions(old, new, limits=LIMITS, **{**options, **overrides})


def changes(result: VersionDiff) -> list[tuple[str, str | None, str | None]]:
    return [(s.status, s.old_key, s.new_key) for s in result.sections]


def edits(section: SectionChange) -> list[DiffOp]:
    return [op for op in section.ops if op.tag != "equal"]


def test_sample_versions() -> None:
    result = diff(md(sample_v10()), md(sample_v11(), "B"))
    assert changes(result) == [
        ("changed", H1.format("1.0"), H1.format("1.1")),
        ("changed", "n:3.2", "n:3.2"),
        ("changed", "n:3.3", "n:3.3"),
        ("changed", "n:8", "n:8"),
    ]
    assert result.unchanged_count == 22 and result.truncated is False
    fee = result.sections[1]
    assert edits(fee) == [DiffOp("replace", "90.000.", "91.000.")]
    assert fee.old_title == fee.new_title == "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc"


def test_equal_text_around_a_change_is_shortened() -> None:
    result = diff(md(sample_v10()), md(sample_v11(), "B"))
    before, _, after = result.sections[1].ops
    assert before.tag == after.tag == "equal" and before.old == before.new
    assert before.old.startswith("… ") and len(before.old.split()) == 13
    assert after.old.endswith(" …") and len(after.old.split()) == 13


def test_identical_versions() -> None:
    result = diff(md(sample_v11()), md(sample_v11(), "B"))
    assert result == VersionDiff(sections=(), unchanged_count=26, truncated=False)


OLD_MD = "## 1. Intro\n\nSubmit one file.\n\n## 2. Scoring\n\nEach test is worth 1 point.\n"


@pytest.mark.parametrize(
    ("fmt", "data"),
    [
        (
            "pdf",
            make_pdf(
                [["1. Intro", "Submit one file.", "2. Scoring", "Each test is worth 2 points."]]
            ),
        ),
        (
            "docx",
            make_docx(
                [
                    ("h2", "1. Intro"),
                    ("p", "Submit one file."),
                    ("h2", "2. Scoring"),
                    ("p", "Each test is worth 2 points."),
                ]
            ),
        ),
    ],
    ids=["pdf", "docx"],
)
def test_cross_format_md_pdf_docx(fmt: str, data: bytes) -> None:
    result = diff(md(OLD_MD), pages_of(fmt, data, "B"))
    assert changes(result) == [("changed", "n:2", "n:2")]
    assert edits(result.sections[0]) == [DiffOp("replace", "1 point.", "2 points.")]


def test_same_content_in_pdf_is_not_a_change() -> None:
    lines = ["1. Intro", "Submit one file.", "2. Scoring", "Each test is worth 1 point."]
    assert diff(md(OLD_MD), pages_of("pdf", make_pdf([lines]), "B")).sections == ()


@pytest.mark.parametrize("fmt", ["docx", "txt", "pdf"])
def test_sample_exports_of_one_version_have_no_change(fmt: str) -> None:
    data = Path(SAMPLE_SPEC).with_name(f"spec.{fmt}").read_bytes()
    exported = pages_of(fmt, data, "B")
    assert changes(diff(md(sample_v11()), exported)) == []
    assert changes(diff(exported, md(sample_v11()))) == []


def test_renamed_section_same_number() -> None:
    new = replace_once(sample_v11(), "### 5.4. Hạn nộp", "### 5.4. Thời hạn nộp bài")
    (section,) = diff(md(sample_v11()), md(new, "B")).sections
    assert (section.status, section.old_key, section.new_key) == ("changed", "n:5.4", "n:5.4")
    assert (section.old_title, section.new_title) == ("5.4. Hạn nộp", "5.4. Thời hạn nộp bài")
    assert section.ops == ()


def test_renumbered_section_is_matched_by_its_title() -> None:
    old = "## 1. A\n\nx\n\n## 2. Quy định nộp bài\n\nNộp một tệp.\n"
    new = "## 1. A\n\nx\n\n## 3. Quy định nộp bài\n\nNộp một tệp.\n"
    assert changes(diff(md(old), md(new, "B"))) == [("changed", "n:2", "n:3")]


def test_added_and_removed() -> None:
    text = sample_v11()
    start, end = text.index("### 6.2."), text.index("## 7.")
    new = text[:start] + "### 6.3. Tham khảo\n\nTài liệu của môn học.\n\n" + text[end:]
    result = diff(md(text), md(new, "B"))
    assert changes(result) == [("removed", "n:6.2", None), ("added", None, "n:6.3")]
    removed, added = result.sections
    assert removed.new_title is None and added.old_title is None
    assert [op.tag for op in removed.ops] == ["delete"] and removed.ops[0].new == ""
    assert added.ops == (DiffOp("insert", "", "Tài liệu của môn học."),)
    assert result.unchanged_count == 25


def test_repeated_titles_are_matched_in_order() -> None:
    old = "## Ví dụ\n\nmột\n\n## Khác\n\nx\n\n## Ví dụ\n\nhai\n"
    result = diff(md(old), md(old.replace("hai", "ba"), "B"))
    assert changes(result) == [("changed", "t:ví dụ", "t:ví dụ")]
    assert edits(result.sections[0]) == [DiffOp("replace", "hai", "ba")]


def test_consecutive_units_of_one_section_merge() -> None:
    def unit(order: int, title: str, text: str) -> KbPage:
        return KbPage("A", "r", order, f"s{order}", None, ("Đề", title), None, text)

    sections = to_sections(
        [unit(1, "1. A", "phần đầu"), unit(2, "1. A", "phần sau"), unit(3, "2. B", "khác")], LIMITS
    )
    assert [s.key for s in sections] == ["n:1", "n:2"]
    assert sections[0].text == "phần đầu\n\nphần sau"


def test_pdf_section_over_two_pages() -> None:
    data = make_pdf([["1. Intro", "Part one."], ["Part two.", "2. Scoring", "One point."]])
    sections = to_sections(pages_of("pdf", data, "A"), LIMITS)
    assert [s.key for s in sections] == ["n:1", "n:2"]
    assert "Part one." in sections[0].text and "Part two." in sections[0].text


def test_code_lines_are_not_headings() -> None:
    sections = to_sections(md(sample_v11()), LIMITS)
    assert len(sections) == 26
    assert not any(s.title.startswith(("#ifndef", "#include")) for s in sections)


def test_document_without_headings_is_one_section() -> None:
    old, new = md("Nộp một tệp.\n"), md("Nộp hai tệp.\n", "B")
    assert changes(diff(old, new)) == [("changed", "pre:", "pre:")]


def test_huge_section_is_one_replace(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(version_diff, "MAX_WORD_PAIRS", 10)
    result = diff(md("## 1. A\n\na b c d e f\n"), md("## 1. A\n\na b c d e g\n", "B"))
    assert result.sections[0].ops == (DiffOp("replace", "a b c d e f", "a b c d e g"),)


def test_markdown_emphasis_ignored() -> None:
    result = diff(md("## 1. A\n\n**Đầu ra.** Số tiền\n"), md("## 1. A\n\nĐầu ra. Số tiền\n", "B"))
    assert result.sections == () and result.unchanged_count == 1


def test_tokens_drop_markdown_but_keep_identifiers_and_operators() -> None:
    text = (
        "- Gọi `read_sessions(a, b)` khi *n* > 5.\n1. Bước\n\n```cpp\n#include <cctype>\n"
        "if (a || b) c = 2*3;\n```\n\n| Cột | Giá |\n|---|---|\n| __A__ | 1 |\n\x7f mục"
    )
    assert " ".join(diff_tokens(text)) == (
        "Gọi read_sessions(a, b) khi n > 5. Bước #include <cctype> if (a || b) c = 2*3; "
        "Cột Giá A 1 mục"
    )


def test_number_that_wraps_to_a_new_line_is_kept() -> None:
    assert diff_tokens("Điểm tối đa là\n10. Nộp muộn bị trừ.\n1. Bước một.\n\n2. Bước hai") == (
        ["Điểm", "tối", "đa", "là", "10.", "Nộp", "muộn", "bị", "trừ."]
        + ["Bước", "một.", "Bước", "hai"]
    )


def test_section_key() -> None:
    assert section_key("3.2. Nhiệm vụ 2") == "n:3.2"
    assert section_key("  10 Phụ lục") == "n:10"
    assert section_key("Ghi   CHÚ") == "t:ghi chú"


def test_truncation() -> None:
    def spec(word: str) -> str:
        return "\n".join(f"## {i}. Mục\n\n{word} {i}\n" for i in range(1, 51))

    many = diff(md(spec("cũ")), md(spec("mới"), "B"))
    assert len(many.sections) == 40 and many.truncated is True and many.unchanged_count == 0

    long_old = "## 1. A\n\n" + " ".join(f"cũ{i} chung{i}" for i in range(200)) + "\n"
    long_new = long_old.replace("cũ", "mới")
    cut = diff(md(long_old), md(long_new, "B"), max_section_chars=200)
    ops = cut.sections[0].ops
    assert 0 < sum(len(op.old) + len(op.new) for op in ops) <= 200
    assert cut.truncated is True
    whole = diff(md(long_old), md(long_new, "B"), max_section_chars=100_000)
    assert whole.truncated is False


def test_to_json_has_the_keys_of_k18() -> None:
    result = VersionDiff(
        sections=(SectionChange("added", None, "n:1", None, "1. A", (DiffOp("insert", "", "x"),)),),
        unchanged_count=3,
        truncated=False,
    )
    data = to_json(result, "6650a1b2c3d4e5f601234520", 1)
    assert data == {
        "previousDocumentId": "6650a1b2c3d4e5f601234520",
        "previousVersion": 1,
        "sections": [
            {
                "status": "added",
                "oldKey": None,
                "newKey": "n:1",
                "oldTitle": None,
                "newTitle": "1. A",
                "ops": [{"tag": "insert", "old": "", "new": "x"}],
            }
        ],
        "unchangedCount": 3,
        "truncated": False,
    }
    assert list(data) == [
        "previousDocumentId", "previousVersion", "sections", "unchangedCount", "truncated"
    ]  # fmt: skip
