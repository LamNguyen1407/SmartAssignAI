from dataclasses import replace

import pytest

from pipelines.answer.code_guard import CODE_REPLACEMENT_VI
from pipelines.assessment.review_types import ReviewInput, ReviewTarget
from pipelines.review.code_view import NumberedCode, number_code
from pipelines.review.schemas import CodeCitationOut, ReviewItemOut, ReviewOutput
from pipelines.review.verify import VerifiedReview, verify_review
from runner.models import ReviewPolicy

FILE = "charging.cpp"
LINES = [f"int x{n};" for n in range(1, 21)] + ["", "}", "    total  += calculateFee(a, b);"]
SOURCE = {FILE: "\n".join(LINES)}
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


def quoted(file: str, line: int) -> CodeCitationOut:
    """Trích đúng chữ của dòng nếu dòng có thật."""
    quote = LINES[line - 1] if 0 < line <= len(LINES) else "int x3;"
    return CodeCitationOut(file=file, line=line, quote=quote)


def item(
    code: str,
    level: int | None = 2,
    *refs: tuple[str, int],
    comment: str = "Hàm này làm nhiều việc.",
) -> ReviewItemOut:
    citations = [quoted(file, line) for file, line in refs or ((FILE, 3),)]
    return ReviewItemOut(code=code, level=level, comment=comment, citations=citations)


def verify(*items: ReviewItemOut, suggestions: tuple[str, ...] = ()) -> VerifiedReview:
    output = ReviewOutput(items=list(items), suggestions=list(suggestions))
    return verify_review(output, INPUT, numbered(), gray_min_lines=3)


def test_unknown_and_duplicate_codes_dropped() -> None:
    review = verify(item("R1", 2), item("X9", 3), item("R1", 3))
    assert [(i.code, i.level) for i in review.items] == [("R1", 2)]
    assert review.dropped == 2


def test_level_rules() -> None:
    review = verify(item("R1", 4), item("T1", 3), item("R2", 2), item("R3", None))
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


def cited(line: int, quote: str) -> VerifiedReview:
    ref = CodeCitationOut(file=FILE, line=line, quote=quote)
    return verify(ReviewItemOut(code="R1", level=2, comment="Dòng này sai.", citations=[ref]))


@pytest.mark.parametrize(
    ("line", "quote"),
    [
        (3, "int x3;"),
        (3, " int  x3 ; "),
        (3, "   3| int x3;"),
        (23, "total += calculateFee(a, b);"),
        (23, "total += calculateFee("),
    ],
)
def test_matching_quote_is_kept(line: int, quote: str) -> None:
    review = cited(line, quote)
    assert [i.citations for i in review.items] == [((FILE, line),)] and review.dropped == 0


@pytest.mark.parametrize(
    ("line", "quote"),
    [
        (4, "int x3;"),  # lệch một dòng
        (3, "return a;"),
        (3, "int"),  # quá ngắn để phân biệt với dòng khác
        (3, ""),
        (3, ";"),
        (21, ""),
        (22, "}"),
    ],
)
def test_quote_that_is_not_on_the_line_is_dropped(line: int, quote: str) -> None:
    review = cited(line, quote)
    assert (review.items, review.dropped) == ((), 1)


def test_complete_short_function_is_replaced() -> None:
    body = "\n".join([*FUNCTION.splitlines()[:6], *FUNCTION.splitlines()[-2:]])
    review = verify(item("R1", comment=f"Nên viết:\n{body}"), suggestions=(f"```cpp\n{body}\n```",))
    assert "demSo" not in review.items[0].comment + review.suggestions[0]
    assert review.items[0].comment.startswith("Nên viết:\n") and review.code_replacements == 2


def test_code_spread_over_the_texts_of_one_review_is_replaced() -> None:
    parts = FUNCTION.splitlines()
    chunks = ["\n".join(["```cpp", *parts[i : i + 3], "```"]) for i in (0, 3, 6)]
    review = verify(
        item("R1", comment=chunks[0]), suggestions=(*chunks[1:], "Dùng std::vector cho gọn.")
    )
    assert "dem" not in review.items[0].comment + "".join(review.suggestions[:2])
    assert review.suggestions[2] == "Dùng std::vector cho gọn." and review.code_replacements == 3


def test_short_code_and_code_names_in_prose_are_kept() -> None:
    texts = tuple(f"Nên truyền std::vector thứ {n} bằng tham chiếu hằng." for n in range(5))
    comment = "Thiếu kiểm tra:\n```cpp\nif (n < 0) {\n    return 0;\n}\n```"
    review = verify(item("R1", comment=comment), suggestions=texts)
    assert (review.items[0].comment, review.suggestions) == (comment, texts)
    assert review.code_replacements == 0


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


OWN_LINES = [
    "int total;",
    "    total += fee;",
    "    return total;",
    "    delete arr;",
    "if (start > end)",
    "    fee = rate * hours;",
    "    cout << fee;",
    "    return 0;",
    "minutes = end - start;",
    "hours = minutes / 60;",
    "if (type = 1) {",
    "    total = fee;",
    "    a += b + c;",
]


def verify_comment(comment: str) -> VerifiedReview:
    source = {FILE: "\n".join(OWN_LINES)}
    code = number_code(source, {}, max_lines=800, nonce="n")
    output = ReviewOutput(
        items=[
            ReviewItemOut(
                code="R1",
                level=1,
                comment=comment,
                citations=[CodeCitationOut(file=FILE, line=1, quote=OWN_LINES[0])],
            )
        ],
        suggestions=[],
    )
    inp = replace(INPUT, files=source, redacted_lines={})
    return verify_review(output, inp, code, gray_min_lines=3)


@pytest.mark.parametrize(
    "comment",
    [
        (
            "Bài khai báo `int total;` ở dòng 1 mà không khởi tạo. Dòng 2 `total += fee;` cộng dồn trên "
            "giá trị rác. Dòng 3 `return total;` nên kết quả không ổn định. Dòng 4 `delete arr;` sai "
            "với mảng, phải là `delete[] arr;`."
        ),
        (
            "Điều kiện `if (start > end)` bỏ sót trường hợp bằng nhau. Dòng 6 `fee = rate * hours;` "
            "không làm tròn lên. Dòng 7 `cout << fee` thiếu xuống dòng. Dòng 8 `return 0;` nằm giữa hàm."
        ),
        (
            "Dòng 9 `minutes = end - start` không xét qua đêm. Dòng 10 `hours = minutes / 60` làm tròn "
            "xuống. Dòng 11 `if (type = 1)` là phép gán. Dòng 12 `total  =  fee;` ghi đè."
        ),
    ],
)
def test_quotes_of_the_students_own_code_are_kept(comment: str) -> None:
    result = verify_comment(comment)
    assert result.code_replacements == 0 and result.items[0].comment == comment


def test_changed_or_completed_lines_still_count() -> None:
    comment = (
        "Sửa thành `int total = 0;`, `total += fee * hours;`, `return total / count;` và "
        "`fee = rate * hours + 1;`."
    )
    result = verify_comment(comment)
    assert result.code_replacements == 4 and "total" not in result.items[0].comment


def test_a_short_part_of_a_line_is_not_a_quote_of_it() -> None:
    comment = "Viết `a += b` rồi `a += b`, sau đó `a += b` và `a += b`."
    assert verify_comment(comment).code_replacements == 4
