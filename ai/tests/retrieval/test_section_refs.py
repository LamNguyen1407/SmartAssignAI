import unicodedata
from dataclasses import replace

import pytest
from answer_fixtures import sample_pages, sample_pdf_pages

from pipelines.kb.store import KbPage
from pipelines.retrieval.section_refs import SectionMention, extract_mentions, match_mentions

PAGES = sample_pages(run_id="r")
PDF_PAGES = sample_pdf_pages()


def _ref(title_prefix: str) -> str:
    (page,) = [p for p in PAGES if p.section_path[-1].startswith(title_prefix)]
    return page.ref


def _page(order: int, title: str, text: str = "", section_no: str | None = None) -> KbPage:
    return KbPage("d", "r", order, f"s{order}", None, (title,), section_no, text)


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Ví dụ 1 ở mục 3.2 nghĩa là gì?", [("example", "1"), ("section", "3.2")]),
        ("nhiem vu 2 yeu cau gi", [("task", "2")]),
        ("What does section 3.2 say about task 4?", [("section", "3.2"), ("task", "4")]),
        ("Sạc 12.4 kWh thì sao?", []),
        ("mục 3.20", [("section", "3.20")]),
        ("Mục 3.2 và phần 3.2.", [("section", "3.2")]),
        ("subtask 2", []),
        (unicodedata.normalize("NFD", "MỤC 5.1"), [("section", "5.1")]),
        ("", []),
    ],
)
def test_extract(question: str, expected: list[tuple[str, str]]) -> None:
    assert extract_mentions(question) == [SectionMention(k, n) for k, n in expected]


def test_section_and_task_match_their_heading() -> None:
    fee = _ref("3.2. Nhiệm vụ 2:")
    assert match_mentions([SectionMention("section", "3.2")], PAGES) == [fee]
    assert match_mentions([SectionMention("task", "2")], PAGES) == [fee]


@pytest.mark.parametrize("number", ["3.20", "9.9"])
def test_unknown_section_matches_nothing(number: str) -> None:
    assert match_mentions([SectionMention("section", number)], PAGES) == []


def test_section_falls_back_to_heading_number() -> None:
    pages = [replace(p, section_no=None) for p in PAGES]
    assert match_mentions([SectionMention("section", "3.2")], pages) == [_ref("3.2.")]
    assert match_mentions([SectionMention("section", "3")], pages) == [_ref("3. ")]


def test_example_falls_back_to_text() -> None:
    refs = match_mentions([SectionMention("example", "1")], PAGES)
    assert _ref("3.2.") in refs and len(refs) <= 3


def test_example_prefers_heading_over_text() -> None:
    pages = [_page(0, "1. Mở đầu", "xem ví dụ 2"), _page(1, "Ví dụ 2: phí"), _page(2, "Ví dụ 20")]
    assert match_mentions([SectionMention("example", "2")], pages) == ["s1"]


def test_number_is_not_matched_as_prefix() -> None:
    pages = [_page(0, "Nhiệm vụ 12"), _page(1, "Khác", "ví dụ 1.5 và ví dụ 10")]
    mentions = [SectionMention("task", "1"), SectionMention("example", "1")]
    assert match_mentions(mentions, pages) == []


def test_refs_are_capped_in_document_order_without_duplicates() -> None:
    numbers = ("5.1", "3.4", "3.2", "3.1", "2.2")
    mentions = [SectionMention("section", n) for n in numbers] + [SectionMention("task", "1")]
    assert match_mentions(mentions, PAGES) == [_ref("2.2."), _ref("3.1."), _ref("3.2.")]


def _match(question: str, pages: list[KbPage]) -> list[str]:
    return match_mentions(extract_mentions(question), pages)


FIVE_TASKS = [
    _page(n, f"3.{n}. Nhiệm vụ {n}: Hàm {n}", "Ví dụ 1. Kết quả.", f"3.{n}") for n in range(1, 6)
]


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Ví dụ 1 của nhiệm vụ 5 tính sao?", ["s5"]),
        ("Ví dụ 1 ở mục 3.4 nghĩa là gì?", ["s4"]),
        ("Ví dụ 1 tính sao?", ["s1", "s2", "s3"]),
        ("Ví dụ 1 ở mục 9.9 nghĩa là gì?", []),
    ],
)
def test_example_label_counts_only_inside_named_section(question: str, expected: list[str]) -> None:
    assert _match(question, FIVE_TASKS) == expected


def test_example_of_named_task_on_sample_spec() -> None:
    assert _match("Ví dụ 1 của nhiệm vụ 4?", PAGES) == [_ref("3.4.")]


def test_example_in_subsection_of_named_task_comes_after_it() -> None:
    def sub(order: int, task: int, title: str, number: str) -> KbPage:
        path = (f"3.{task}. Nhiệm vụ {task}", title)
        return KbPage("d", "r", order, f"s{order}", None, path, number, "Ví dụ 1. Kết quả.")

    pages = [
        sub(1, 1, "3.1.1. Minh hoạ", "3.1.1"),
        _page(2, "3.2. Nhiệm vụ 2", "", "3.2"),
        sub(3, 2, "3.2.1. Minh hoạ", "3.2.1"),
    ]
    assert _match("ví dụ 1 của nhiệm vụ 2", pages) == ["s2", "s3"]
    assert _match("ví dụ 1 ở mục 3.2", pages) == ["s2", "s3"]


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("mục 3.1", ["p2"]),
        ("nhiệm vụ 1", ["p2"]),
        ("mục 3.2", ["p2", "p3"]),
        ("nhiệm vụ 2", ["p2", "p3"]),
        ("mục 3.4", ["p5"]),
        ("nhiệm vụ 4", ["p5"]),
        ("mục 5.3", ["p7"]),
        ("mục 9.9", []),
    ],
)
def test_pdf_section_starting_mid_page(question: str, expected: list[str]) -> None:
    assert _match(question, PDF_PAGES) == expected


def test_pdf_preprocessor_lines_are_not_headings() -> None:
    page = KbPage("d", "r", 0, "p1", 1, ("1. Mở đầu",), "1", "#include <a>\n#define TASK task 7")
    assert _match("task 7", [page]) == []


def test_every_named_pdf_section_comes_before_continuation_pages() -> None:
    assert _match("mục 3.3 và mục 6.1", PDF_PAGES) == ["p3", "p7", "p4"]
    assert _match("mục 6.1 và nhiệm vụ 3", PDF_PAGES) == ["p3", "p7", "p4"]


def test_single_named_pdf_section_keeps_its_continuation_pages() -> None:
    assert _match("mục 3.3", PDF_PAGES) == ["p3", "p4", "p5"]


def test_continuation_units_come_before_examples() -> None:
    parent = "3.2. Nhiệm vụ 2"
    pages = [
        KbPage("d", "r", 1, "s1", None, (parent,), "3.2", ""),
        KbPage("d", "r", 2, "s2", None, (parent, "3.2.1. Minh hoạ"), "3.2.1", "Ví dụ 1. Kết quả."),
        KbPage("d", "r", 3, "s3", None, (parent, "Lưu ý"), "3.2", ""),
    ]
    assert _match("ví dụ 1 ở mục 3.2", pages) == ["s1", "s3", "s2"]


def test_section_number_must_end_at_a_boundary() -> None:
    array = KbPage("d", "r", 1, "s1", None, ("1. A", "2D array"), "1", "")
    assert _match("mục 2", [array, _page(2, "2. B", section_no="2")]) == ["s2"]
    for title in ("2. B", "2 B", "2.B", "2"):
        assert _match("mục 2", [_page(1, title)]) == ["s1"]
