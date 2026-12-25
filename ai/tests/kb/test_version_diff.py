import random
import re
import time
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
    options: dict = {
        "old_format": "md",
        "new_format": "md",
        "title_cutoff": 0.8,
        "max_sections": 40,
        "max_section_chars": 6000,
    }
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
    result = diff(md(OLD_MD), pages_of(fmt, data, "B"), new_format=fmt)
    assert changes(result) == [("changed", "n:2", "n:2")]
    assert edits(result.sections[0]) == [DiffOp("replace", "1 point.", "2 points.")]


def test_same_content_in_pdf_is_not_a_change() -> None:
    lines = ["1. Intro", "Submit one file.", "2. Scoring", "Each test is worth 1 point."]
    pdf = pages_of("pdf", make_pdf([lines]), "B")
    assert diff(md(OLD_MD), pdf, new_format="pdf").sections == ()


@pytest.mark.parametrize("fmt", ["docx", "txt", "pdf"])
def test_sample_exports_of_one_version_have_no_change(fmt: str) -> None:
    data = Path(SAMPLE_SPEC).with_name(f"spec.{fmt}").read_bytes()
    exported = pages_of(fmt, data, "B")
    assert changes(diff(md(sample_v11()), exported, new_format=fmt)) == []
    assert changes(diff(exported, md(sample_v11()), old_format=fmt)) == []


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


def renumber(text: str, pattern: str, first: int, by: int) -> str:
    """Đổi số ở các dòng tiêu đề khớp `pattern` (nhóm 2 là số) từ `first` trở đi."""

    def shift(match: re.Match[str]) -> str:
        number = int(match[2])
        return f"{match[1]}{number + by if number >= first else number}{match[3]}"

    return re.sub(pattern, shift, text, flags=re.MULTILINE)


def with_new_chapter_3(text: str) -> str:
    text = renumber(text, r"^(#+ )(\d+)((?:\.\d+)*\. )", 3, 1)
    return replace_once(text, "\n## 4. ", "\n## 3. Làm nhóm\n\nMỗi nhóm hai người.\n\n## 4. ")


def with_new_section_3_2(text: str) -> str:
    text = renumber(text, r"^(### 3\.)(\d+)(\. )", 2, 1)
    return replace_once(text, "\n### 3.3. ", "\n### 3.2. Báo cáo\n\nViết một trang.\n\n### 3.3. ")


@pytest.mark.parametrize(
    ("insert", "key", "renumbered"),
    [(with_new_chapter_3, "n:3", 21), (with_new_section_3_2, "n:3.2", 3)],
    ids=["chapter", "subsection"],
)
def test_section_inserted_or_deleted_in_the_middle(insert, key: str, renumbered: int) -> None:
    short, long = sample_v11(), insert(sample_v11())
    added = diff(md(short), md(long, "B"))
    assert [(s.old_key, s.new_key) for s in added.sections if s.status == "added"] == [(None, key)]
    removed = diff(md(long), md(short, "B"))
    assert [s.old_key for s in removed.sections if s.status == "removed"] == [key]
    for result in (added, removed):
        moved = [s for s in result.sections if s.status == "changed"]
        assert len(moved) == renumbered and result.unchanged_count == 26 - renumbered
        assert all(s.ops == () for s in moved)
        assert len(result.sections) == renumbered + 1


def test_real_change_next_to_an_inserted_section() -> None:
    new = replace_once(with_new_chapter_3(sample_v10()), "**90.000**", "**92.000**")
    result = diff(md(sample_v10()), md(new, "B"))
    (fee,) = [s for s in result.sections if s.status == "changed" and s.ops]
    assert (fee.old_key, fee.new_key) == ("n:3.2", "n:4.2")
    assert edits(fee) == [DiffOp("replace", "90.000.", "92.000.")]


def test_renumbered_sections_do_not_crowd_out_a_real_change() -> None:
    old = "\n".join(f"## {i}. Mục số {i} cũ\n\nnội dung {i}\n" for i in range(1, 51))
    new = "## 1. Mới\n\nx\n\n" + renumber(old, r"^(## )(\d+)(\. )", 1, 1)
    result = diff(md(old), md(replace_once(new, "nội dung 50", "nội dung khác"), "B"))
    assert len(result.sections) == 40 and result.truncated is True
    assert result.sections[0].status == "added"
    assert result.sections[-1].new_key == "n:51" and result.sections[-1].ops


def test_repeated_child_titles_follow_their_parent() -> None:
    def task(number: int, name: str, text: str) -> str:
        return f"## {number}. {name}\n\n### {number}.1. Đầu vào\n\n{text}\n\n"

    old = task(1, "Đọc tệp", "một số") + task(2, "In bảng", "hai số")
    new = task(1, "Đọc tệp", "một số") + task(2, "Kiểm tra", "x") + task(3, "In bảng", "ba số")
    result = diff(md(old), md(new, "B"))
    assert changes(result) == [
        ("added", None, "n:2"),
        ("added", None, "n:2.1"),
        ("changed", "n:2", "n:3"),
        ("changed", "n:2.1", "n:3.1"),
    ]
    swapped = task(1, "Đọc tệp", "hai số") + task(2, "In bảng", "một số")
    assert changes(diff(md(old), md(swapped, "B"))) == [
        ("changed", "n:1.1", "n:1.1"),
        ("changed", "n:2.1", "n:2.1"),
    ]


def test_repeated_title_inserted_before_its_twin() -> None:
    old = "## Ví dụ\n\nmột\n\n## Khác\n\nx\n\n## Ví dụ\n\nhai\n"
    new = "## Ví dụ\n\nkhông\n\n## Mới\n\ny\n\n" + old
    assert changes(diff(md(old), md(new, "B"))) == [
        ("added", None, "t:ví dụ"),
        ("added", None, "t:mới"),
    ]


def test_removed_section_stands_after_the_one_before_it() -> None:
    old = "".join(f"## {name}\n\n{name} {name}\n\n" for name in ("Alpha", "Bravo", "Charlie"))
    new = "## Alpha\n\nkhác\n\n## Charlie\n\nkhác\n"
    assert [s.status for s in diff(md(old), md(new, "B")).sections] == [
        "changed", "removed", "changed"
    ]  # fmt: skip


SAME_FORMAT = [
    ("void swap(int a, int b);", "void swap(int *a, int *b);", ("md", "docx", "txt", "pdf")),
    ("int main(char *argv)", "int main(char **argv)", ("md", "docx", "txt", "pdf")),
    ("dùng biến _count chung", "dùng biến count chung", ("md", "docx", "txt", "pdf")),
    ("Kết quả:\n*\n**\n***", "Kết quả:\n***\n**\n*", ("docx", "txt", "pdf")),
    ("Hạn nộp:\n20. 10. 2026 lúc 23h59", "Hạn nộp:\n27. 10. 2026 lúc 23h59", ("md", "txt", "pdf")),
    ("Số lần:\n10. Mỗi lần 5 phút.", "Số lần:\n3. Mỗi lần 5 phút.", ("md", "txt", "pdf")),
    (
        "Làm:\n1. a.\n2. b.\nTối đa:\n3. Mỗi lần",
        "Làm:\n1. a.\n2. b.\nTối đa:\n1. Mỗi lần",
        ("md", "docx", "txt", "pdf"),
    ),
    ("Cộng:\n+ 0,5 điểm", "Cộng:\n- 0,5 điểm", ("md", "docx", "txt", "pdf")),
    ("Quá giờ:\n> 90 phút", "Quá giờ:\n90 phút", ("md", "docx", "txt", "pdf")),
    ("In ra:\n\n-----\nhết", "In ra:\n\n=====\nhết", ("docx", "txt", "pdf")),
    ("Điểm \uf0a3 5", "Điểm \uf0b3 5", ("pdf",)),
    ("| A | B |\n|---|---|\n| > 90 | + 10 % |", "| A | B |\n|---|---|\n| 90 | + 10 % |", ("md", "docx")),
    ("| A | B |\n|---|---|\n| 90 | + 10 % |", "| A | B |\n|---|---|\n| 90 | - 10 % |", ("md", "docx")),
    ("```\n0. Thoat\n```", "```\n9. Thoat\n```", ("md", "docx", "txt")),
    ("```\n*\n**\n```", "```\n**\n*\n```", ("md", "docx", "txt")),
    ("```\nint a;\n-----\n```", "```\nint a;\n=====\n```", ("md", "docx", "txt")),
    ("```\n> 5\n```", "```\n5\n```", ("md", "docx", "txt")),
    ("Gọi `f(*p)` và `*q`.", "Gọi `f(p)` và `q`.", ("md",)),
]  # fmt: skip


@pytest.mark.parametrize(
    ("old", "new", "fmt"), [(old, new, fmt) for old, new, fmts in SAME_FORMAT for fmt in fmts]
)
def test_small_real_change_is_reported(old: str, new: str, fmt: str) -> None:
    def section(text: str, document_id: str) -> list[KbPage]:
        ref = "p1" if fmt == "pdf" else "s1"
        return [KbPage(document_id, "r", 0, ref, None, ("1. A",), None, f"# 1. A\n{text}")]

    result = diff(section(old, "A"), section(new, "B"), old_format=fmt, new_format=fmt)
    assert changes(result) == [("changed", "n:1", "n:1")]
    assert edits(result.sections[0])


@pytest.mark.parametrize("fmt", ["docx", "pdf"])
def test_pointer_added_across_formats_is_reported(fmt: str) -> None:
    lines = ["1. Intro", "void swap(int *a, int *b);", "2. Scoring", "One point."]
    data = make_pdf([lines]) if fmt == "pdf" else make_docx(
        [("h2", lines[0]), ("code", lines[1]), ("h2", lines[2]), ("p", lines[3])]
    )  # fmt: skip
    old = "## 1. Intro\n\n```cpp\nvoid swap(int a, int b);\n```\n\n## 2. Scoring\n\nOne point.\n"
    result = diff(md(old), pages_of(fmt, data, "B"), new_format=fmt)
    assert changes(result) == [("changed", "n:1", "n:1")]


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("**Đầu *ra*.** `x`", "Đầu ra. x"),
        ("một **hai\nba** bốn", "một hai ba bốn"),
        ("| A |\n|---|\n| x \\| y |", "| A |\n|:-----:|\n| x \\| y |"),
        ("1. a.\n2. b.\n\nRồi:\n\n1. c.", "1. a.\n2. b.\n\nRồi:\n\n1. c."),
        ("~~~cpp\nint a;\n~~~", "```\nint a;\n```"),
    ],
)
def test_markdown_syntax_alone_is_not_a_change(old: str, new: str) -> None:
    assert diff(md(f"## 1. A\n\n{old}\n"), md(f"## 1. A\n\n{new}\n", "B")).sections == ()


def test_heading_style_is_not_a_change() -> None:
    old, new = "Mục A\n=====\n\nx\n\nMục B\n---\n\ny\n", "# Mục A\n\nx\n\n## Mục B\n\ny\n"
    assert diff(md(old), md(new, "B")).sections == ()


def test_new_list_item_does_not_change_the_next_numbers() -> None:
    old = "## 1. A\n\n1. Đọc tệp.\n2. In bảng.\n3. Đóng tệp.\n"
    new = "## 1. A\n\n1. Đọc tệp.\n2. Kiểm tra.\n3. In bảng.\n4. Đóng tệp.\n"
    (section,) = diff(md(old), md(new, "B")).sections
    assert edits(section) == [DiffOp("insert", "", "Kiểm tra.")]


def every_second_word(word: str, count: int) -> str:
    return " ".join(f"{word}{i} và" for i in range(count))


def test_section_that_costs_too_much_is_one_replace() -> None:
    old, new = every_second_word("cũ", 1500), every_second_word("mới", 1500)
    pages = md(f"## 1. A\n\n{old}\n"), md(f"## 1. A\n\n{new}\n", "B")
    result = diff(*pages, max_section_chars=100_000)
    assert result.sections[0].ops == (DiffOp("replace", old, new),)


@pytest.fixture
def spent(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    """Số bước mỗi lần so được phép chạy."""
    steps_run: list[int] = []
    charge = version_diff._Matcher.charge

    def counted(self, steps: int) -> None:
        charge(self, steps)
        steps_run.append(steps)

    monkeypatch.setattr(version_diff._Matcher, "charge", counted)
    return steps_run


def test_work_is_bounded_for_the_whole_document(
    monkeypatch: pytest.MonkeyPatch, spent: list[int]
) -> None:
    monkeypatch.setattr(version_diff, "MAX_WORD_PAIRS", 5_000)
    monkeypatch.setattr(version_diff, "MAX_TOTAL_WORD_PAIRS", 12_000)

    def spec(word: str) -> list[KbPage]:
        return md("\n\n".join(f"## {i}. A\n\n{every_second_word(word, 60)}" for i in range(1, 31)))

    result = diff(spec("cũ"), spec("mới"))
    assert 0 < sum(spent) <= 12_000
    assert len(result.sections) == 30
    assert [op.tag for op in result.sections[-1].ops] == ["replace"]


def test_sections_over_the_cap_are_not_compared(monkeypatch: pytest.MonkeyPatch) -> None:
    compared: list[int] = []
    word_ops = version_diff._word_ops
    monkeypatch.setattr(
        version_diff, "_word_ops", lambda *args: compared.append(1) or word_ops(*args)
    )

    def spec(word: str) -> list[KbPage]:
        return md("\n\n".join(f"## {i}. A\n\n{word} {i}" for i in range(1, 11)))

    result = diff(spec("cũ"), spec("mới"), max_sections=3)
    assert len(result.sections) == len(compared) == 3 and result.truncated is True


def test_close_title_search_is_bounded(monkeypatch: pytest.MonkeyPatch, spent: list[int]) -> None:
    rng = random.Random(1)
    words = ["bài", "tập", "lớn", "môn", "học", "kỹ", "thuật", "lập", "trình"]

    def spec(text: str) -> list[KbPage]:
        titles = (" ".join(rng.sample(words, 9)) for _ in range(40))
        return md("\n\n".join(f"## {t}\n\n{text} {i}" for i, t in enumerate(titles)))  # fmt: skip

    old, new = spec("cũ"), spec("mới")
    assert "changed" in {s.status for s in diff(old, new, max_sections=100).sections}
    spent.clear()
    monkeypatch.setattr(version_diff, "MAX_TITLE_PAIRS", 20_000)
    monkeypatch.setattr(version_diff, "MAX_TOTAL_WORD_PAIRS", 0)
    statuses = {s.status for s in diff(old, new, max_sections=100).sections}
    assert {"added", "removed"} <= statuses and 0 < sum(spent) <= 20_000


def test_empty_side_is_all_added_or_removed() -> None:
    pages = md("## 1. A\n\nx\n")
    assert changes(diff([], pages)) == [("added", None, "n:1")]
    assert changes(diff(pages, [])) == [("removed", "n:1", None)]


def test_long_heading_is_cut_in_the_result() -> None:
    title = "Một tiêu đề rất dài " * 500
    result = diff(md(f"## {title}\n\ncũ\n"), md(f"## {title}\n\nmới\n", "B"))
    (section,) = result.sections
    for text in (section.old_key, section.new_key, section.old_title, section.new_title):
        assert text is not None and len(text) <= 300
    assert result.truncated is True


def test_common_words_stay_comparable_in_a_long_section() -> None:
    # `autojunk` của difflib bỏ qua từ lặp nhiều khi dãy từ 200 phần tử trở lên
    old = "## 1. A\n\n" + "cũ" + " và" * 300 + "\n"
    (section,) = diff(md(old), md(old.replace("cũ", "mới"), "B")).sections
    assert edits(section) == [DiffOp("replace", "cũ", "mới")]


def test_one_very_long_line_of_dashes_is_read_in_linear_time() -> None:
    line = "-" * 100_000 + "x"
    start = time.perf_counter()
    assert diff_tokens(line) == [line]
    # so khớp bậc hai mất hàng chục giây ở độ dài này, tuyến tính chỉ vài mili giây
    assert time.perf_counter() - start < 2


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


def cut_flags(result: VersionDiff) -> list[bool]:
    return [section["truncated"] for section in to_json(result, "d", 1)["sections"]]


def test_only_the_cut_section_is_marked() -> None:
    def spec(word: str, points: int) -> str:
        long = " ".join(f"{word}{i} chung{i}" for i in range(200))
        rest = "".join(f"## {i}. Điểm {i}\n\nTối đa {points} điểm.\n\n" for i in (2, 3))
        return f"## 1. A\n\n{long}\n\n{rest}"

    result = diff(md(spec("cũ", 1)), md(spec("mới", 2), "B"), max_section_chars=200)
    assert cut_flags(result) == [True, False, False] and result.truncated is True


def test_too_many_sections_marks_no_section() -> None:
    def spec(word: str) -> str:
        return "\n".join(f"## {i}. Mục\n\n{word} {i}\n" for i in range(1, 5))

    result = diff(md(spec("cũ")), md(spec("mới"), "B"), max_sections=3)
    assert cut_flags(result) == [False] * 3 and result.truncated is True


def test_long_title_marks_its_section() -> None:
    title = "Một tiêu đề rất dài " * 50

    def spec(word: str) -> str:
        return f"## {title}\n\n{word}\n\n## 2. B\n\n{word}\n"

    result = diff(md(spec("cũ")), md(spec("mới"), "B"))
    assert cut_flags(result) == [True, False] and result.truncated is True


TABLE = "## 1. A\n\n| Mục | Trừ | Cộng |\n|---|---|---|\n{}\n"


def test_a_value_moved_to_an_empty_cell_is_a_change() -> None:
    old, new = (TABLE.format(row) for row in ("| Nộp trễ | 2 | |", "| Nộp trễ | | 2 |"))
    (section,) = diff(md(old), md(new, "B")).sections
    assert section.status == "changed"
    assert " ".join(op.old for op in section.ops).split()[-3:] == ["trễ", "2", "(trống)"]
    assert " ".join(op.new for op in section.ops).split()[-3:] == ["trễ", "(trống)", "2"]


@pytest.mark.parametrize("row", ["|Nộp trễ|2||", "| Nộp trễ | 2 |  |  ", "  | Nộp trễ | 2 | |"])
def test_spacing_of_a_table_row_is_not_a_change(row: str) -> None:
    result = diff(md(TABLE.format("| Nộp trễ | 2 | |")), md(TABLE.format(row), "B"))
    assert result.sections == ()


def test_closing_border_of_a_table_row_is_not_a_cell() -> None:
    result = diff(md(TABLE.format("| a | b | c |")), md(TABLE.format("| a | b | c"), "B"))
    assert result.sections == ()


def test_empty_cells_are_ignored_across_formats() -> None:
    assert "(trống)" not in diff_tokens("| a | | 2 |", "md", "docx")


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
                "truncated": False,
            }
        ],
        "unchangedCount": 3,
        "truncated": False,
    }
    assert list(data) == [
        "previousDocumentId", "previousVersion", "sections", "unchangedCount", "truncated"
    ]  # fmt: skip
