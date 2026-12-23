from answer_fixtures import sample_pdf_pages

from pipelines.kb.store import KbPage
from pipelines.retrieval.expand import expand_units
from pipelines.retrieval.section_refs import extract_mentions, match_mentions


def _unit(n: int, chars: int = 30, page: int | None = None, path: tuple[str, ...] = ("A",)):
    prefix = "s" if page is None else "p"
    return KbPage("d", "r", n, f"{prefix}{n}", page, path, None, "x" * chars)


def _refs(refs: list[str], pages: list[KbPage], budget: int = 1000) -> list[str]:
    units = expand_units(refs, pages, budget_tokens=budget, chars_per_token=3.0)
    return [u.ref for u in units]


def test_unit_appears_once_in_rank_order() -> None:
    pages = [_unit(n) for n in range(4, 9)]
    assert _refs(["s7", "s7", "s5"], pages) == ["s7", "s5"]


def test_first_unit_always_kept() -> None:
    assert _refs(["s1", "s2"], [_unit(1, 300), _unit(2, 3)], budget=5) == ["s1"]


def test_budget_keeps_top_ranked_units() -> None:
    pages = [_unit(1), _unit(2), _unit(3)]  # 10 token mỗi đơn vị
    assert _refs(["s3", "s1", "s2"], pages, budget=20) == ["s3", "s1"]


def test_stops_at_first_unit_that_does_not_fit() -> None:
    pages = [_unit(1), _unit(2, 300), _unit(3, 3)]
    assert _refs(["s1", "s2", "s3"], pages, budget=20) == ["s1"]


def test_pdf_hit_brings_next_page_of_same_section() -> None:
    same = [_unit(3, page=3), _unit(4, page=4), _unit(5, page=5)]
    assert _refs(["p3"], same) == ["p3", "p4"]
    assert _refs(["p5"], same) == ["p5"]
    assert _refs(["p3", "p4"], same) == ["p3", "p4", "p5"]
    other = [_unit(3, page=3), _unit(4, page=4, path=("B",))]
    assert _refs(["p3"], other) == ["p3"]


def test_pdf_section_overflowing_from_mid_page_is_kept_whole() -> None:
    pages = sample_pdf_pages()
    assert _refs(["p2"], pages, budget=10_000) == ["p2", "p3"]  # 3.2 bắt đầu giữa p2
    assert _refs(["p4"], pages, budget=10_000) == ["p4", "p5"]  # 3.3 phủ cả p4
    assert _refs(["p5"], pages, budget=10_000) == ["p5"]  # p6 mở đầu bằng mục khác


def test_code_comment_does_not_hide_pdf_section_overflow() -> None:
    text = "## 3.2. Tính tiền\n# 1. Doc du lieu\n# 2. Tinh tien"
    path = ("3. Nhiệm vụ", "3.2. Tính tiền")
    pages = [
        KbPage("d", "r", 0, "p1", 1, path, "3.2", text),
        KbPage("d", "r", 1, "p2", 2, path, "3.2", "phần còn lại"),
    ]
    assert _refs(["p1"], pages) == ["p1", "p2"]


def test_named_sections_enter_budget_before_continuation_pages() -> None:
    pages = sample_pdf_pages()
    named = match_mentions(extract_mentions("mục 3.3, mục 3.4 và mục 5.3"), pages)
    assert named == ["p3", "p5", "p7"]

    def expand(budget: int) -> list[str]:
        units = expand_units(
            ["p1"], pages, named_refs=named, budget_tokens=budget, chars_per_token=3.0
        )
        return [u.ref for u in units]

    assert expand(4000) == ["p3", "p5", "p7"]
    assert expand(100_000) == ["p3", "p5", "p7", "p4", "p1", "p2"]


def test_next_pdf_page_over_budget_is_dropped() -> None:
    pages = [_unit(3, page=3), _unit(4, 300, page=4), _unit(5, page=5, path=("B",))]
    assert _refs(["p3", "p5"], pages, budget=20) == ["p3"]


def test_non_pdf_hit_does_not_bring_next_unit() -> None:
    assert _refs(["s1"], [_unit(1), _unit(2)]) == ["s1"]


def test_unknown_ref_is_ignored() -> None:
    assert _refs(["s99", "s1"], [_unit(1)]) == ["s1"]
    assert _refs([], [_unit(1)]) == []
