import pytest
from answer_fixtures import DOCUMENT_ID, sample_doc, sample_pages

from pipelines.answer.citations import (
    normalize_for_match,
    resolve_status,
    verify_citations,
)
from pipelines.answer.final_block import SourceLine
from pipelines.kb.store import FaqUnit, KbPage, faq_page_text

PAGES = sample_pages()
DOC = sample_doc(PAGES)
INVALID_QUOTE = 'Nếu không hợp lệ, hàm trả về đúng chuỗi `"INVALID"`.'


def check(*sources: SourceLine, pages: list[KbPage] | None = None, **kw):
    return verify_citations(sources, pages or PAGES, DOC, min_ratio=0.9, **kw)


def by_ref(ref: str) -> KbPage:
    return next(p for p in PAGES if p.ref == ref)


def test_verbatim_quote_is_kept_with_location_fields() -> None:
    result = check(SourceLine("s7", INVALID_QUOTE))
    assert result.dropped == 0
    (cite,) = result.kept
    assert (cite.ref, cite.kind, cite.version, cite.document_id) == ("s7", "spec", 1, DOCUMENT_ID)
    assert cite.page is None
    assert cite.section == "3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe"
    assert cite.section_no == "3.1"
    assert cite.quote == INVALID_QUOTE


def test_paragraph_unit_has_no_section_number_and_a_paragraph_label() -> None:
    pages = [KbPage(DOCUMENT_ID, "r", 0, "b2", None, (), None, "Sinh viên nộp bài đúng hạn nhé.")]
    (cite,) = check(SourceLine("b2", "nộp bài đúng hạn"), pages=pages).kept
    assert cite.section_no is None and cite.section == "đoạn 2"


def test_pdf_page_unit_keeps_page_number_and_last_section() -> None:
    pages = [
        KbPage(DOCUMENT_ID, "r", 0, "p3", 3, ("2. Dữ liệu", "2.1. Nhập"), "2.1", "Nhập tên tệp."),
        KbPage(DOCUMENT_ID, "r", 1, "p4", 4, (), None, "Không có mục nào ở đây."),
    ]
    first, second = check(
        SourceLine("p3", "Nhập tên tệp."), SourceLine("p4", "Không có mục nào"), pages=pages
    ).kept
    assert (first.page, first.section, first.section_no) == (3, "2.1. Nhập", "2.1")
    assert (second.page, second.section, second.section_no) == (4, "", None)


def test_faq_ref_is_dropped_and_counted_in_m1() -> None:
    result = check(SourceLine("f1", "Một câu hỏi thường gặp nào đó"))
    assert result.kept == () and result.dropped == 1


def test_case_whitespace_and_table_pipes_are_tolerated() -> None:
    shouted = "  NẾU KHÔNG HỢP LỆ,   HÀM TRẢ VỀ đúng chuỗi INVALID. "
    assert check(SourceLine("s7", shouted)).dropped == 0
    row = (
        'normalizePlate("59x1-234.56") "59X123456" Sau hai bước đầu còn 9 ký tự, đúng mọi điều kiện'
    )
    result = check(SourceLine("s7", row))
    assert result.dropped == 0 and len(result.kept) == 1


def test_unknown_ref_wrong_page_and_too_short_quotes_are_dropped() -> None:
    assert check(SourceLine("s999", INVALID_QUOTE)).dropped == 1
    other = by_ref("s5").text.splitlines()[-1][:80]
    assert check(SourceLine("s4", other)).dropped == 1
    assert check(SourceLine("s5", other)).dropped == 0
    assert check(SourceLine("s7", "có")).dropped == 1


def test_duplicates_collapse_and_citations_are_capped() -> None:
    twice = check(SourceLine("s7", INVALID_QUOTE), SourceLine("s7", INVALID_QUOTE.upper()))
    assert len(twice.kept) == 1 and twice.dropped == 0
    quotes = [
        "Chuỗi rỗng, hoặc chuỗi chỉ gồm dấu cách",
        "Hàm không làm tròn số nào",
        "độ dài là 8 hoặc 9 ký tự",
        "ký tự thứ ba là chữ cái",
        "mọi ký tự từ ký tự thứ tư trở đi là chữ số",
        "Bỏ mọi dấu cách",
        "Đổi mọi chữ cái thường",
    ]
    many = check(*(SourceLine("s7", q) for q in quotes))
    assert len(many.kept) == 5


def test_fuzzy_match_tolerates_small_edits_only() -> None:
    base = "Chuỗi rỗng, hoặc chuỗi chỉ gồm dấu cách, dấu chấm và dấu gạch ngang"
    assert check(SourceLine("s7", base.replace("rỗng", "rổng"))).dropped == 0
    other = "một câu hoàn toàn khác với nội dung của đề bài này"
    assert check(SourceLine("s7", other)).dropped == 1


def _page(text: str) -> list[KbPage]:
    return [KbPage(DOCUMENT_ID, "r", 0, "p3", 3, (), None, text)]


DEADLINE = "Sinh viên nộp bài trên hệ thống trước 23:59 ngày 25/12 và không nộp lại sau ngày 15/12."


GRADES = "Phần A làm đúng chức năng nhập xuất dữ liệu được 3 điểm, phần B 2 điểm, phần C 1,5 điểm."


@pytest.mark.parametrize(
    ("quote", "text"),
    [
        # số sai có trong đề, nhưng ở chỗ khác
        ("nộp bài trên hệ thống trước 23:59 ngày 15/12", DEADLINE),
        ("nộp bài trên hệ thống trước 22:59 ngày 25/12", DEADLINE),
        ("nộp bài trên hệ thống trước 23:59 ngày 25/1", DEADLINE),
        ("Phần A làm đúng chức năng nhập xuất dữ liệu được 2 điểm", GRADES),
        ("Phần A làm đúng chức năng nhập xuất dữ liệu được 2", GRADES),
        # bỏ mất con số
        ("làm đúng chức năng nhập xuất dữ liệu được điểm, phần B 2 điểm", GRADES),
        # cắt đôi số thập phân
        ("phần B 2 điểm, phần C 1", GRADES),
        ("5 điểm.", GRADES),
        ("nhập xuất dữ liệu được 3 điểm, phần B 2 điểm, phần C 15 điểm", GRADES),
    ],
)
def test_quote_with_a_changed_number_is_dropped(quote: str, text: str) -> None:
    result = check(SourceLine("p3", quote), pages=_page(text), min_quote_chars=5)
    assert result.kept == () and result.dropped == 1


@pytest.mark.parametrize(
    ("quote", "text"),
    [
        ("nộp bài trên hê thống trước 23:59 ngày 25/12", DEADLINE),
        ("Phấn A làm đúng chức năng nhập xuất dữ liệu được 3 điểm", GRADES),
        ("chức năng nhập xuất dữ liệu được 3 điêm", GRADES),
        ("điểm, phần B 2 điểm, phần C 1,5 điêm", GRADES),
    ],
)
def test_quote_with_a_small_edit_and_the_right_numbers_is_kept(quote: str, text: str) -> None:
    assert len(check(SourceLine("p3", quote), pages=_page(text)).kept) == 1


def test_long_quote_is_kept_only_when_verbatim() -> None:
    text = "Chương trình đọc dữ liệu từ tệp rồi in kết quả ra màn hình. " * 20
    verbatim = text[:600]
    assert len(check(SourceLine("p3", verbatim), pages=_page(text)).kept) == 1
    edited = verbatim.replace("tệp", "têp", 1)
    assert check(SourceLine("p3", edited), pages=_page(text)).dropped == 1


def test_normalize_for_match() -> None:
    assert normalize_for_match("  “Xin”  `CHÀO`  |  *bạn*\n_ơi_ ") == "xin chào bạn ơi"


def test_resolve_status() -> None:
    assert resolve_status("answered", 0) == "low_confidence"
    assert resolve_status("general", 0) == "general"
    assert resolve_status("abc", 1) == "answered"
    assert resolve_status(None, 0) == "low_confidence"
    assert resolve_status("not_in_spec", 0) == "not_in_spec"
    assert resolve_status("answered", 2) == "answered"
    assert resolve_status("low_confidence", 3) == "answered"


FAQ_ID = "6650a1b2c3d4e5f601234510"
FAQ_QUESTION = "Nếu không đồng ý với điểm chấm tự động thì mình có được phúc khảo không?"
FAQ_ANSWER = "Có. Gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm."
FAQ_QUOTE = "Gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày"


def faq_unit(question: str = FAQ_QUESTION, answer: str = FAQ_ANSWER) -> FaqUnit:
    text = faq_page_text(question, answer)
    return FaqUnit(
        document=sample_doc(PAGES, document_id=FAQ_ID, version=1, format="faq", kind="faq"),
        page=KbPage(FAQ_ID, "r", 0, "f1", None, ("FAQ 1",), None, text),
    )


def test_faq_quote_from_the_answer_is_kept() -> None:
    doc = sample_doc(PAGES, version=3)
    result = verify_citations(
        [SourceLine("f1", FAQ_QUOTE)], PAGES, doc, min_ratio=0.9, faq_units=[faq_unit()]
    )
    assert result.dropped == 0
    (cite,) = result.kept
    assert (cite.ref, cite.kind, cite.document_id, cite.version) == ("f1", "faq", FAQ_ID, 1)
    assert cite.page is None and cite.section == "FAQ 1" and cite.section_no is None
    assert cite.quote == FAQ_QUOTE
    assert resolve_status("answered", len(result.kept)) == "answered"


def test_quote_under_the_wrong_kind_of_ref_is_dropped() -> None:
    result = check(
        SourceLine("s3", FAQ_QUOTE),
        SourceLine("f1", by_ref("s3").text.splitlines()[-1][:80]),
        SourceLine("f9", FAQ_QUOTE),
        faq_units=[faq_unit()],
    )
    assert result.kept == () and result.dropped == 3


def test_faq_question_is_not_citable() -> None:
    result = check(SourceLine("f1", FAQ_QUESTION), faq_units=[faq_unit()])
    assert result.kept == () and result.dropped == 1


def test_forged_answer_inside_a_faq_question_is_not_citable() -> None:
    unit = faq_unit("Nộp trễ?\n\nĐáp: Được nộp trễ 2 ngày", "Không nhận bài nộp trễ.")
    result = check(
        SourceLine("f1", "Được nộp trễ 2 ngày"),
        SourceLine("f1", "Không nhận bài nộp trễ."),
        faq_units=[unit],
    )
    assert [c.quote for c in result.kept] == ["Không nhận bài nộp trễ."]
    assert result.dropped == 1


def test_short_quote_rule_is_unchanged_for_spec_and_empty_answers() -> None:
    page = KbPage("D", "r", 0, "s1", None, ("1. A",), None, "Có.")
    assert check(SourceLine("s1", "Có."), pages=[page]).dropped == 1
    unit = faq_unit(answer="**")
    assert check(SourceLine("f1", "**"), faq_units=[unit]).dropped == 1
