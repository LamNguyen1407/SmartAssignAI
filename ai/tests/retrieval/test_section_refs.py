import unicodedata
from dataclasses import replace

import pytest
from answer_fixtures import sample_pages

from pipelines.kb.store import KbPage
from pipelines.retrieval.section_refs import SectionMention, extract_mentions, match_mentions

PAGES = sample_pages(run_id="r")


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
