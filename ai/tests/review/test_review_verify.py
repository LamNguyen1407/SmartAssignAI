from pipelines.answer.code_guard import CODE_REPLACEMENT_VI
from pipelines.assessment.review_types import ReviewInput, ReviewTarget
from pipelines.review.code_view import NumberedCode, number_code
from pipelines.review.schemas import CodeCitationOut, ReviewItemOut, ReviewOutput
from pipelines.review.verify import VerifiedReview, verify_review
from runner.models import ReviewPolicy

FILE = "charging.cpp"
SOURCE = {FILE: "\n".join(f"int x{n};" for n in range(1, 21))}
LEVELS = ("Mức 0", "Mức 1", "Mức 2", "Mức 3")
FUNCTION = "\n".join(
    ["int demSo(int n) {", "    int dem = 0;"]
    + [f"    dem += n / {n};" for n in range(1, 9)]
    + ["    return dem;", "}"]
)


def target(code: str, evidence: str = "review") -> ReviewTarget:
    levels = LEVELS if evidence == "review" else ()
    return ReviewTarget(code, f"Tiêu chí {code}", "", evidence, levels, None)  # type: ignore[arg-type]


INPUT = ReviewInput(
    request_id="req-12345678",
    student_ref="ref-0000001",
    files=SOURCE,
    redacted_lines={FILE: [1]},
    policy=ReviewPolicy(protected_identifiers=["calculateFee"], max_code_lines=10),
    targets=(target("R1"), target("R2"), target("R3"), target("T1", "tests")),
    evidence_lines=(),
)


def numbered() -> NumberedCode:
    return number_code(SOURCE, INPUT.redacted_lines, max_lines=800, nonce="n")


def item(
    code: str,
    level: int | None = 2,
    *refs: tuple[str, int],
    comment: str = "Hàm này làm nhiều việc.",
) -> ReviewItemOut:
    citations = [CodeCitationOut(file=file, line=line) for file, line in refs or ((FILE, 3),)]
    return ReviewItemOut(code=code, level=level, comment=comment, citations=citations)


def verify(*items: ReviewItemOut, suggestions: tuple[str, ...] = ()) -> VerifiedReview:
    output = ReviewOutput(items=list(items), suggestions=list(suggestions))
    return verify_review(output, INPUT, numbered())


def test_unknown_and_duplicate_codes_dropped() -> None:
    review = verify(item("R1", 2), item("X9", 3), item("R1", 3))
    assert [(i.code, i.level) for i in review.items] == [("R1", 2)]
    assert review.dropped == 2


def test_level_rules() -> None:
    review = verify(item("R1", 5), item("T1", 3), item("R2", 2), item("R3", None))
    assert [(i.code, i.level) for i in review.items] == [("T1", None), ("R2", 2)]
    assert review.dropped == 2
    assert [i.level for i in verify(item("R1", 0), item("R2", 3), item("R3", -1)).items] == [0, 3]


def test_bad_citations() -> None:
    uncited = ReviewItemOut(code="R3", level=1, comment="Không trích gì.", citations=[])
    review = verify(
        item("R1", 2, (FILE, 999), ("main.cpp", 3)),
        item("R2", 2, (FILE, 4), (FILE, 0), (FILE, 4)),
        uncited,
    )
    assert [(i.code, i.citations) for i in review.items] == [("R2", ((FILE, 4),))]
    assert review.dropped == 2


def test_redacted_line_not_citable() -> None:
    review = verify(item("R1", 2, (FILE, 1)), item("R2", 2, (FILE, 1), (FILE, 2)))
    assert [(i.code, i.citations) for i in review.items] == [("R2", ((FILE, 2),))]
    assert review.dropped == 1


def test_solution_code_replaced() -> None:
    fenced = f"Viết lại như sau:\n```cpp\n{FUNCTION}\n```\n"
    protected = "Sửa thành:\nint calculateFee(int startMinute, int endMinute) {\nlà xong."
    review = verify(
        item("R1", comment=protected), suggestions=(fenced, "Tách hàm đọc dữ liệu riêng.")
    )
    assert CODE_REPLACEMENT_VI in review.suggestions[0] and "demSo" not in review.suggestions[0]
    assert review.suggestions[1] == "Tách hàm đọc dữ liệu riêng."
    assert CODE_REPLACEMENT_VI in review.items[0].comment
    assert "startMinute" not in review.items[0].comment
    assert review.code_replacements == 2


def test_naming_a_protected_function_in_prose_is_kept() -> None:
    comment = "Hàm calculateFee dài, nên tách phần tính phí chiếm chỗ."
    review = verify(item("R1", comment=comment))
    assert (review.items[0].comment, review.code_replacements) == (comment, 0)


def test_pii_scrubbed_from_comment() -> None:
    review = verify(
        item("R1", comment="Bài của MSSV 0000001 thiếu kiểm tra."),
        suggestions=("Liên hệ a@example.com",),
    )
    assert "0000001" not in review.items[0].comment
    assert review.suggestions == ("Liên hệ [email]",)


def test_blank_texts() -> None:
    review = verify(item("R1", 1, comment="  \n"), suggestions=(" ", "", "Đặt tên biến rõ hơn."))
    assert (review.items[0].comment, review.items[0].level) == ("", 1)
    assert review.suggestions == ("Đặt tên biến rõ hơn.",)
