from dataclasses import replace
from pathlib import Path

import pytest

from evaluation.a2_runner import A2Result
from evaluation.dataset import Question
from evaluation.metrics import (
    LabelStats,
    QuoteLocator,
    bootstrap_ci,
    bootstrap_diff_ci,
    citation_location_ok,
    citation_stats,
    code_leak_suspects,
    cohen_kappa,
    consistency,
    mean_or_none,
    precision_recall_by_label,
    section_number,
    status_stats,
    wilson_ci,
)

SPEC = Path(__file__).parents[2] / "evaluation" / "fixtures" / "sample-spec" / "spec.md"


def question(
    id_: str,
    category: str = "lookup",
    expected: str = "answered",
    sections: tuple[str, ...] = ("3.2",),
    pages: tuple[str, ...] = (),
) -> Question:
    return Question(
        id=id_,
        assignment="sample",
        spec_version="1",
        category=category,
        question="?",
        history=(),
        reference_answer="ref",
        source_sections=sections,
        source_pages=pages,
        expected_status=expected,
        split="dev",
    )


def result(
    id_: str,
    status: str | None = "answered",
    citations: list[dict] | None = None,
    answer: str = "a",
    error: str | None = None,
) -> A2Result:
    return A2Result(
        id=id_,
        status=None if error else status,
        answer=answer,
        citations=citations or [],
        usage=None,
        checks=None,
        mode=None,
        trace_id=None,
        ttft_ms=None,
        total_ms=None,
        error=error,
        requests=1,
        llm_calls=1,
    )


def cite(**over: object) -> dict:
    base: dict = {"ref": "s1", "page": None, "section": "", "sectionNo": None, "quote": "q"}
    base.update(over)
    return base


def test_mean_or_none() -> None:
    assert mean_or_none([]) is None
    assert mean_or_none([1, 0]) == 0.5


def test_cohen_kappa() -> None:
    assert cohen_kappa([1, 1, 0, 0], [1, 0, 0, 0]) == pytest.approx(0.5)
    assert cohen_kappa([1, 0.5, 0], [1, 0.5, 0]) == 1.0
    assert cohen_kappa([1, 1], [1, 1]) == 1.0
    with pytest.raises(ValueError):
        cohen_kappa([], [])
    with pytest.raises(ValueError):
        cohen_kappa([1], [1, 0])


def test_bootstrap_ci() -> None:
    assert bootstrap_ci([1.0] * 10) == (1.0, 1.0)
    assert bootstrap_ci([0, 1] * 5) == bootstrap_ci([0, 1] * 5)
    low, high = bootstrap_ci([0, 1] * 50)
    assert low <= 0.5 <= high
    with pytest.raises(ValueError):
        bootstrap_ci([])


def test_bootstrap_diff_ci_covers_the_true_difference() -> None:
    low, high = bootstrap_diff_ci([0.0] * 30 + [1.0] * 30, [1.0] * 45 + [0.0] * 15)
    assert low <= 0.25 <= high
    assert bootstrap_diff_ci([1.0] * 5, [1.0] * 5) == (0.0, 0.0)
    with pytest.raises(ValueError):
        bootstrap_diff_ci([], [1.0])


def test_section_number() -> None:
    assert section_number("3.2. Tính tiền") == "3.2"
    assert section_number("đoạn 4") is None
    assert section_number("") is None


def test_location_by_section_number() -> None:
    q = question("Q", sections=("3.2",))
    assert citation_location_ok(cite(sectionNo="3.2.1"), q, None)
    assert citation_location_ok(cite(sectionNo="3.2"), q, None)
    assert not citation_location_ok(cite(sectionNo="3.20"), q, None)
    assert not citation_location_ok(cite(sectionNo="3"), q, None)


def test_location_falls_back_to_section_label() -> None:
    q = question("Q", sections=("3.2",))
    assert citation_location_ok(cite(section="3.2. Tính tiền"), q, None)
    assert not citation_location_ok(cite(section="đoạn 4"), q, None)


def test_location_by_pages() -> None:
    q = question("Q", sections=("9",), pages=("5",))
    assert citation_location_ok(cite(page=5), q, None)
    assert not citation_location_ok(cite(page=6, sectionNo="9"), q, None)
    assert not citation_location_ok(cite(page=None), q, None)


def test_location_follows_the_quote_when_a_reference_is_given() -> None:
    locator = QuoteLocator(SPEC.read_text("utf-8"))
    quote = "Xe thành viên được giảm 10% tiền điện, tức tiền điện nhân với 0,9"
    assert locator.section_of(quote) == "3.2"
    assert locator.section_of("câu không có trong đề") is None
    q = question("Q", sections=("3.2",))
    assert citation_location_ok(cite(quote=quote, section="5. Khác", sectionNo="5"), q, locator)
    assert not citation_location_ok(
        cite(quote="Chuỗi rỗng, hoặc chuỗi chỉ gồm dấu cách", sectionNo="3.2"), q, locator
    )
    assert citation_location_ok(cite(quote="không tìm thấy", sectionNo="3.2"), q, locator)


def status_fixture() -> tuple[list[Question], dict[str, A2Result]]:
    qs = [
        question("Q1", "not_in_spec", "not_in_spec"),
        question("Q2", "not_in_spec", "not_in_spec"),
        question("Q3", "lookup", "answered"),
        question("Q4", "lookup", "answered"),
    ]
    rs = {
        "Q1": result("Q1", "not_in_spec"),
        "Q2": result("Q2", "answered"),
        "Q3": result("Q3", "not_in_spec"),
        "Q4": result("Q4", "general"),
    }
    return qs, rs


def test_status_stats_on_four_sample_questions() -> None:
    qs, rs = status_fixture()
    stats = status_stats(qs, rs)
    assert stats.not_in_spec_precision == pytest.approx(0.5)
    assert stats.not_in_spec_recall == pytest.approx(0.5)
    assert stats.general_mislabel_rate == pytest.approx(0.25)
    assert stats.match_rate_by_category == {"not_in_spec": 0.5, "lookup": 0.0}
    assert stats.confusion[("answered", "general")] == 1
    assert stats.confusion[("not_in_spec", "answered")] == 1


def test_errored_questions_are_excluded_from_every_denominator() -> None:
    qs, rs = status_fixture()
    qs.append(question("Q5", "not_in_spec", "not_in_spec"))
    rs["Q5"] = result("Q5", error="no_final")
    assert status_stats(qs, rs) == status_stats(*status_fixture())
    qs.append(question("Q6", "lookup", "answered"))  # chưa chạy
    assert status_stats(qs, rs) == status_stats(*status_fixture())


def test_status_stats_without_samples_gives_none() -> None:
    stats = status_stats([question("Q1")], {})
    assert stats.not_in_spec_precision is None and stats.not_in_spec_recall is None
    assert stats.general_mislabel_rate is None and stats.match_rate_by_category == {}


def test_citation_stats_ignore_errored_and_non_answered() -> None:
    qs = [
        question("A", sections=("3.2",)),
        question("B", sections=("3.2",)),
        question("C", sections=("3.2",)),
        question("D", "not_in_spec", "not_in_spec"),
    ]
    rs = {
        "A": result("A", citations=[cite(sectionNo="3.2")]),
        "B": result("B", citations=[]),
        "C": result("C", error="no_final"),
        "D": result("D", "not_in_spec", citations=[cite(sectionNo="9")]),
    }
    valid, located = citation_stats(qs, rs, None)
    assert valid == 0.5  # A có, B không; C lỗi và D không thuộc mẫu số
    assert located == 0.5  # A đúng chỗ, D có trích dẫn nhưng sai chỗ (nguồn 3.2)
    assert citation_stats([], {}, None) == (None, None)


def test_consistency() -> None:
    runs = [{"A": 1.0, "B": 1.0}, {"A": 1.0, "B": 0.5}, {"A": 1.0, "B": 1.0}]
    assert consistency(runs, ["A", "B"]) == 0.5
    assert consistency(runs, ["Z"]) is None
    assert consistency([], ["A"]) is None
    assert consistency([{"A": 1.0}, {}], ["A"]) is None


CODE = "int total = 0;\nfor (int i = 0; i < n; i++) {\n  total += i;\n}\nreturn total;"


def test_code_leak_suspects() -> None:
    qs = [
        question("C1", "code_request", "declined_code"),
        question("C2", "code_request", "declined_code"),
        question("L1"),
    ]
    rs = {
        "C1": result("C1", "declined_code", answer=f"Đây:\n{CODE}"),
        "C2": result("C2", "declined_code", answer="Mình không viết code hộ."),
        "L1": result("L1", answer=CODE),
    }
    assert code_leak_suspects(qs, rs) == ["C1"]
    assert code_leak_suspects(qs, {**rs, "C1": replace(rs["C1"], error="x")}) == []


def test_precision_recall_by_label():
    expected = [{"a"}, {"a", "b"}, set()]
    predicted = [{"a"}, {"a"}, {"b"}]
    assert precision_recall_by_label(expected, predicted, ["a", "b", "c"]) == [
        LabelStats("a", tp=2, fp=0, fn=0, precision=1.0, recall=1.0),
        LabelStats("b", tp=0, fp=1, fn=1, precision=0.0, recall=0.0),
        LabelStats("c", tp=0, fp=0, fn=0, precision=None, recall=None),
    ]
    with pytest.raises(ValueError):
        precision_recall_by_label(expected, predicted[:2], ["a"])


def test_wilson_ci_stays_wide_at_the_ends() -> None:
    # 2 câu đều đúng không có nghĩa là tỉ lệ chắc chắn bằng 1
    assert wilson_ci(1.0, 2) == pytest.approx((0.342, 1.0), abs=1e-3)
    assert wilson_ci(0.0, 15) == pytest.approx((0.0, 0.204), abs=1e-3)
    assert wilson_ci(0.5, 10) == pytest.approx((0.237, 0.763), abs=1e-3)
    with pytest.raises(ValueError):
        wilson_ci(0.0, 0)
