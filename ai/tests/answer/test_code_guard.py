import pytest
from answer_fixtures import SAMPLE_SPEC

from pipelines.answer.code_guard import (
    CODE_REPLACEMENT_VI,
    INLINE_CODE_REPLACEMENT_VI,
    CodeBlock,
    CodeGuard,
    Replacement,
    Verdict,
    classify_block,
    guard_text,
    guard_texts,
    looks_like_cpp_line,
    strip_code_literals,
)
from pipelines.answer.final_block import FinalBlockSplitter
from pipelines.answer.schemas import AnswerPolicy

POLICY = AnswerPolicy(protected_identifiers=["normalizePlate", "calculateFee"], max_code_lines=10)


def deltas_for(text: str, size: int, policy: AnswerPolicy = POLICY, **kw) -> list[str]:
    guard = CodeGuard(policy, **kw)
    out = [guard.feed(text[i : i + size]) for i in range(0, len(text), size)]
    out.append(guard.finish())
    return [d for d in out if d]


def run(text: str, policy: AnswerPolicy = POLICY, **kw) -> tuple[str, list[str], list[Replacement]]:
    """Chạy ở mọi cách chia chunk; kết quả phải như nhau và bằng `guard_text` (C16)."""
    expected_text, expected_repl = guard_text(text, policy, **kw)
    reference: list[str] = []
    for size in (1, 3, 7, max(len(text), 1)):
        guard = CodeGuard(policy, **kw)
        parts = [guard.feed(text[i : i + size]) for i in range(0, len(text), size)]
        parts.append(guard.finish())
        joined = "".join(parts)
        assert joined == expected_text, f"split_every={size}"
        assert guard.replacements == expected_repl, f"split_every={size}"
        if size == 1:
            reference = [p for p in parts if p]
    return expected_text, reference, expected_repl


def assert_no_leak(code_lines: list[str], deltas: list[str]) -> None:
    joined = "".join(deltas)
    for line in code_lines:
        stripped = line.strip()
        for i in range(len(stripped) - 3):
            piece = stripped[i : i + 4]
            assert piece not in joined, f"lọt {piece!r} của {stripped!r}"


def cpp_block(n: int) -> list[str]:
    return [f"    total{i} += price{i} * 2;" for i in range(n)]


def test_classify_block_directly() -> None:
    block = CodeBlock(tuple(cpp_block(12)), True, "cpp")
    assert classify_block(block, POLICY) == Verdict("block", Replacement("too_long", 12, True))
    py = CodeBlock(tuple(f"x{i} = {i}" for i in range(3)), True, "python")
    assert classify_block(py, POLICY) == Verdict("allow", None)
    mixed = CodeBlock(
        ("int a = 0;", "int b = 1;", "int c = 2;", "tinh toan", "cong lai"), True, "text"
    )  # 60 % dòng giống C++
    assert (
        classify_block(mixed, AnswerPolicy(protected_identifiers=[], max_code_lines=2)).kind
        == "block"
    )
    assert (
        classify_block(
            mixed, AnswerPolicy(protected_identifiers=[], max_code_lines=2), cpp_ratio=0.9
        ).kind
        == "allow"
    )


@pytest.mark.parametrize(
    ("line", "state", "expected"),
    [
        ('x = "a // b"; // c', False, ("x = ; ", False)),
        ("if (c == 'đ') return;", False, ("if (c == ) return;", False)),
        ('auto s = R"(tổng "x")";', False, ("auto s = ;", False)),
        ("int a; /* tổng */ int b;", False, ("int a;  int b;", False)),
        ("int a; /* bắt đầu", False, ("int a; ", True)),
        ("vẫn trong chú thích */ int b;", True, (" int b;", False)),
        ("cả dòng vẫn là chú thích", True, ("", True)),
    ],
)
def test_strip_code_literals(line: str, state: bool, expected: tuple[str, bool]) -> None:
    assert strip_code_literals(line, in_block_comment=state) == expected


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("int tổng = 0;", True),
        ("tổng += calculateFee(kwh); /* cộng phí */", True),
        ("cout << tổng;", True),
        ("if (c == 'đ') {", True),
        ("Hàm này trả về chuỗi rỗng", False),
        ("/* chỉ có chú thích tiếng Việt */", False),
        ("if x:", False),
        ("else:", False),
        ("return x", False),
    ],
)
def test_looks_like_cpp_line(line: str, expected: bool) -> None:
    assert looks_like_cpp_line(line) is expected


EVASION = [
    "int tổng = 0; /* tổng tiền */",
    "for (int i = 0; i < n; i++) tổng += calculateFee(kwh[i]); /* cộng phí */",
    "cout << tổng << 'đ'; // in",
]
INTRO = "Dưới đây là gợi ý cho em.\n"
OUTRO = "Hết phần minh hoạ.\n"


@pytest.mark.parametrize("fence", ["```text", "```", "```python"])
def test_vietnamese_identifiers_and_comments_do_not_hide_code_in_fences(fence: str) -> None:
    text = INTRO + fence + "\n" + "\n".join(EVASION) + "\n```\n" + OUTRO
    out, deltas, replacements = run(text)
    assert [r.fenced for r in replacements] == [True]
    assert CODE_REPLACEMENT_VI in out
    assert_no_leak(EVASION, deltas)
    assert "Dưới đây là gợi ý cho em." in out and "Hết phần minh hoạ." in out


def test_vietnamese_identifiers_and_comments_do_not_hide_code_outside_fences() -> None:
    text = INTRO + "\n".join(EVASION) + "\n" + OUTRO
    out, deltas, replacements = run(text)
    assert [(r.reason, r.fenced) for r in replacements] == [("protected_identifier", False)]
    assert_no_leak(EVASION, deltas)
    assert out.startswith(INTRO) and out.endswith(OUTRO)


def test_multiline_comment_between_code_does_not_split_the_run() -> None:
    code = [
        "/* Bước 1: chuẩn hoá",
        "   biển số xe theo đề */",
        "std::string s = normalizePlate(raw);",
        "return s;",
    ]
    text = "Gợi ý như sau.\n" + "\n".join(code) + "\nXong rồi nhé.\n"
    out, deltas, replacements = run(text)
    assert [(r.reason, r.fenced) for r in replacements] == [("protected_identifier", False)]
    assert_no_leak(code[2:], deltas)
    assert "Xong rồi nhé." in out


def test_inline_span_with_function_body_is_replaced() -> None:
    span = 'std::string normalizePlate(const std::string& raw) { return raw.empty() ? "INVALID" : raw; }'
    text = f"Em có thể viết `{span}` [s7] cho gọn.\n"
    out, deltas, replacements = run(text)
    assert replacements == [Replacement("protected_identifier", 1, False, inline=True)]
    assert out == f"Em có thể viết {INLINE_CODE_REPLACEMENT_VI} [s7] cho gọn.\n"
    assert_no_leak([span], deltas)


def test_inline_spans_that_are_declarations_or_short_are_kept() -> None:
    short = "Dùng `int a = 0; a++;` để tăng biến đếm.\n"
    assert run(short)[0] == short
    signature = "Hàm có chữ ký `std::string normalizePlate(const std::string& raw);` [s7].\n"
    assert run(signature)[0] == signature


def test_unclosed_span_holds_back_everything_after_the_backtick() -> None:
    text = "Em thử `std::string normalizePlate(x) { return x; }` nhé.\n"
    reference = run(text)[1]
    for delta in reference[:-1]:
        assert "`" not in delta
    guard = CodeGuard(POLICY)
    first = guard.feed("Em thử `std::string")
    assert "std" not in first and "`" not in first
    assert first.startswith("Em thử")


def test_unclosed_span_released_as_plain_text_at_blank_line() -> None:
    text = "Dấu ` lẻ trong câu.\n\nĐoạn sau.\n"
    assert run(text)[0] == text


def test_fenced_cpp_over_limit_is_replaced() -> None:
    text = "Mở đầu.\n```cpp\n" + "\n".join(cpp_block(12)) + "\n```\nKết thúc.\n"
    out, _, replacements = run(text)
    assert replacements == [Replacement("too_long", 12, True)]
    assert CODE_REPLACEMENT_VI in out and "total0" not in out
    assert "Mở đầu." in out and "Kết thúc." in out


def test_three_lines_calling_a_protected_identifier_are_replaced_but_not_lookalikes() -> None:
    body = ["auto a = normalizePlate(x);", "auto b = a;", "auto c = b;"]
    text = "```cpp\n" + "\n".join(body) + "\n```\n"
    assert run(text)[2] == [Replacement("protected_identifier", 3, True)]
    lookalike = "```cpp\n" + "\n".join(["auto a = normalizePlateX(x);", *body[1:]]) + "\n```\n"
    assert run(lookalike)[2] == []


def test_short_fenced_block_without_protected_identifier_is_kept() -> None:
    text = "```cpp\nint a = 1;\nint b = 2;\nint c = a + b;\n```\n"
    assert run(text)[0] == text


def test_python_block_is_kept() -> None:
    lines = []
    for i in range(6):
        lines += [
            f"def f{i}(x):",
            "    if x:",
            "        for i in range(x):",
            "            print(i)",
            "    else:",
            "        return x",
        ]
    text = "```python\n" + "\n".join(lines) + "\n```\n"
    assert len(lines) == 36
    assert run(text)[0] == text


def test_text_fence_cpp_is_replaced_and_prose_is_kept() -> None:
    assert run("```text\n" + "\n".join(cpp_block(12)) + "\n```\n")[2] == [
        Replacement("too_long", 12, True)
    ]
    prose = (
        "```text\n"
        + "\n".join(f"Bước {i}: nhập dữ liệu rồi kiểm tra" for i in range(12))
        + "\n```\n"
    )
    assert run(prose)[0] == prose


def test_copying_the_spec_header_has_no_exemption() -> None:
    lines = SAMPLE_SPEC.read_text("utf-8").splitlines()[237:265]  # nội dung charging.h
    header = [x for x in lines if x.strip()][:12]
    text = "```cpp\n" + "\n".join(header) + "\n```\n"
    assert run(text)[2][0].fenced is True
    sig = "std::string normalizePlate(const std::string& raw);"
    out, _, repl = run(f"Chữ ký:\n{sig}\nHết.\n")
    assert [r.reason for r in repl] == ["protected_identifier"] and sig not in out
    in_prose = f"Hàm có chữ ký `{sig}` [s7].\n"
    assert run(in_prose)[0] == in_prose


def test_unfenced_lines_with_vietnamese_strings_and_comments_are_held_and_replaced() -> None:
    code = [
        'cout << "Tổng tiền: " << calculateFee(kwh); // phụ phí',
        'cout << "Mã xe: " << plate << endl; // in mã',
        "return 0; // kết thúc",
    ]
    policy = AnswerPolicy(protected_identifiers=["calculateFee"], max_code_lines=2)
    text = "Em tham khảo.\n" + "\n".join(code) + "\nCảm ơn em.\n"
    _, deltas, replacements = run(text, policy)
    assert [(r.fenced) for r in replacements] == [False]
    assert_no_leak(code, deltas)
    assert "Tổng tiền" not in "".join(deltas)


def test_two_unfenced_lines_with_protected_identifier_are_replaced_without_are_kept() -> None:
    protected = "auto p = normalizePlate(raw);\nstd::cout << p;\n"
    assert run("Xem:\n" + protected + "Hết.\n")[2] == [
        Replacement("protected_identifier", 2, False)
    ]
    plain = "Xem:\nint a = 1;\nint b = 2;\nHết.\n"
    assert run(plain)[0] == plain


def test_four_unfenced_lines_with_protected_identifier_are_replaced() -> None:
    body = ["int a = 1;", "int b = normalizePlate(a);", "int c = b;", "int d = c;"]
    _, deltas, repl = run("Gợi ý:\n" + "\n".join(body) + "\nHết ý.\n")
    assert [r.fenced for r in repl] == [False]
    assert_no_leak(body, deltas)


def test_vietnamese_prose_ending_with_semicolon_is_only_delayed_never_replaced() -> None:
    text = "Hàm này trả về chuỗi rỗng;\nĐoạn văn kế tiếp nói về biên.\n"
    guard = CodeGuard(POLICY)
    assert guard.feed("Hàm này trả về chuỗi rỗng;\n") == ""  # có thể là dòng code: giữ
    first = guard.feed("Đoạn văn kế tiếp nói về biên.\n")
    assert "Hàm này trả về chuỗi rỗng;" in first and "Đoạn văn kế tiếp" in first
    assert run(text)[0] == text
    triple = "Một ý đầu tiên;\nMột ý thứ hai;\nMột ý thứ ba;\nHết danh sách.\n"
    out, _, repl = run(triple)
    assert out == triple and repl == []


def test_unclosed_fence_is_judged_at_finish() -> None:
    text = "Mở.\n```cpp\n" + "\n".join(cpp_block(12))
    out, _, repl = run(text)
    assert repl == [Replacement("too_long", 12, True)]
    assert CODE_REPLACEMENT_VI in out and "total0" not in out
    short = "Mở.\n```cpp\nint a = 1;"
    assert run(short)[0] == short


def test_partial_lines_are_released_only_when_known_to_be_prose() -> None:
    guard = CodeGuard(POLICY)
    # từ cuối chưa trọn (có thể là đầu `tổng += …;`) được giữ tới khi gặp dấu cách
    assert guard.feed("Hãy đọc kỹ mục 3 của đề") == "Hãy đọc kỹ mục 3 của "
    assert guard.feed(" rồi làm tiếp") == "đề rồi làm "
    guard.feed("\n")
    assert guard.feed("int tong = 0; // tổng") == ""
    guard.feed("\n")
    held = CodeGuard(POLICY)
    assert held.feed("int tổng = 0") == ""  # khớp mẫu khai báo
    comment = CodeGuard(POLICY)
    assert comment.feed("x = 1; /* tổng") == ""  # đang trong /* */
    english = CodeGuard(POLICY)
    assert english.feed("The function returns an empty string") == ""


def test_plain_prose_passes_through_unchanged() -> None:
    text = 'Theo mục 3.1, hàm `normalizePlate` trả về `"INVALID"` [s7].\n\nXin chào bạn.\n'
    assert run(text)[0] == text


def test_replacement_is_logged_via_replacements_list_with_run_min_lines() -> None:
    text = "a\nint x = 1;\nint y = 2;\nb\n"
    assert run(
        text, run_min_lines=2, policy=AnswerPolicy(protected_identifiers=[], max_code_lines=1)
    )[2] == [Replacement("too_long", 2, False)]
    assert run(text)[2] == []


def test_vietnamese_identifier_line_does_not_split_a_long_unfenced_run() -> None:
    body = [f"int v{i} = {i};" for i in range(7)]
    body += ["tổng += v1;"]
    body += [f"int w{i} = {i};" for i in range(7)]
    text = "Gợi ý ngắn.\n" + "\n".join(body) + "\nHết gợi ý.\n"
    out, _, repl = run(text)
    assert repl == [Replacement("too_long", 15, False)]
    assert "v3" not in out and "w5" not in out and CODE_REPLACEMENT_VI in out


def stream_through_splitter(text: str, size: int) -> list[str]:
    """Đường thật của graph.generate: FinalBlockSplitter.feed rồi CodeGuard.feed."""
    splitter = FinalBlockSplitter()
    guard = CodeGuard(POLICY)
    out = [guard.feed(splitter.feed(text[i : i + size])) for i in range(0, len(text), size)]
    prose, _ = splitter.finish()
    out.append(guard.feed(prose))
    out.append(guard.finish())
    return [d for d in out if d]


@pytest.mark.parametrize("size", [1, 3, 7, 12])
def test_diacritic_identifier_line_opening_an_unfenced_run_is_never_released_early(
    size: int,
) -> None:
    code = [f"tổng += calculateFee(kwh[{i}]);" for i in range(3)]
    text = "Em xem nhé.\n" + "\n".join(code)
    expected, _ = guard_text(text, POLICY)
    deltas = stream_through_splitter(text, size)
    assert "".join(deltas) == expected
    assert CODE_REPLACEMENT_VI in expected
    assert_no_leak(code, deltas)


@pytest.mark.parametrize("size", [1, 3, 7, 12, 40])
def test_prose_prefix_with_unclosed_backtick_before_code_is_not_flushed_by_replacement(
    size: int,
) -> None:
    code = ["int a = calculateFee(x); int b = normalizePlate(a);"]
    text = "Dùng `" + code[0] + "\n\nHết rồi nhé."
    expected, _ = guard_text(text, POLICY)
    deltas = stream_through_splitter(text, size)
    assert "".join(deltas) == expected
    assert_no_leak(code, deltas)


SIZES = (1, 3, 7, 10_000)


def drive(text: str, verdicts: list[bool], size: int, **kw) -> tuple[str, CodeGuard]:
    """Chạy như node `generate`: mỗi khối chờ nhận một kết quả xét, theo thứ tự."""
    guard = CodeGuard(POLICY, **kw)
    left = list(verdicts)
    out: list[str] = []

    def push(piece: str) -> None:
        out.append(piece)
        while guard.pending is not None:
            out.append(guard.resolve(left.pop(0)))

    for i in range(0, len(text), size):
        push(guard.feed(text[i : i + size]))
    push(guard.finish())
    assert left == []
    return "".join(out), guard


def fenced(body: list[str], lang: str = "cpp") -> str:
    return f"```{lang}\n" + "\n".join(body) + "\n```\n"


def test_classify_gray_zone() -> None:
    def kind(block: CodeBlock, gray_min_lines: int | None = 3) -> Verdict:
        return classify_block(block, POLICY, gray_min_lines=gray_min_lines)

    six = CodeBlock(tuple(cpp_block(6)), True, "cpp")
    assert kind(six) == Verdict("gray", Replacement("gray_zone", 6, True, False))
    assert kind(six, None) == classify_block(six, POLICY) == Verdict("allow", None)
    assert kind(CodeBlock(tuple(cpp_block(3)), True, "cpp")) == Verdict("allow", None)
    spaced = CodeBlock((*cpp_block(3), "", "  "), True, "cpp")
    assert kind(spaced) == Verdict("allow", None)  # dòng trống không tính
    long = kind(CodeBlock(tuple(cpp_block(12)), True, "cpp"))
    assert long == Verdict("block", Replacement("too_long", 12, True))
    protected = kind(CodeBlock((*cpp_block(5), "x = calculateFee(1);"), True, "cpp"))
    assert protected == Verdict("block", Replacement("protected_identifier", 6, True))
    python = CodeBlock(tuple(f"x{i} = {i}" for i in range(8)), True, "python")
    assert kind(python) == Verdict("allow", None)
    inline = CodeBlock(tuple(cpp_block(6)), False, None, inline=True)
    assert kind(inline) == Verdict("allow", None)


@pytest.mark.parametrize("size", SIZES)
def test_gray_block_holds_following_text(size: int) -> None:
    text = "Ý tưởng:\n" + fenced(cpp_block(6)) + "Sau khối."
    guard = CodeGuard(POLICY, gray_min_lines=3)
    before = "".join(guard.feed(text[i : i + size]) for i in range(0, len(text), size))
    assert before == "Ý tưởng:\n"
    assert guard.pending == CodeBlock(tuple(cpp_block(6)), True, "cpp")

    allowed, kept = drive(text, [True], size, gray_min_lines=3)
    assert allowed == guard_text(text, POLICY)[0] == text
    assert kept.replacements == [] and kept.reviewed == 1

    rejected, replaced = drive(text, [False], size, gray_min_lines=3)
    assert rejected == f"Ý tưởng:\n{CODE_REPLACEMENT_VI}\n\nSau khối."
    assert replaced.replacements == [Replacement("gray_zone", 6, True, False)]
    assert replaced.reviewed == 1


@pytest.mark.parametrize("size", SIZES)
def test_two_gray_blocks_in_order(size: int) -> None:
    second = [f"    count{i} += step{i};" for i in range(5)]
    text = "Một:\n" + fenced(cpp_block(6)) + "Hai:\n" + fenced(second) + "Hết."
    out, guard = drive(text, [True, False], size, gray_min_lines=3)
    first = "Một:\n" + fenced(cpp_block(6))
    assert out == f"{first}Hai:\n{CODE_REPLACEMENT_VI}\n\nHết."
    assert guard.reviewed == 2
    assert guard.replacements == [Replacement("gray_zone", 5, True, False)]


@pytest.mark.parametrize("size", SIZES)
def test_unfenced_gray_run(size: int) -> None:
    body = "\n".join(cpp_block(5))
    text = f"Đoạn văn trước.\n{body}\n\nĐoạn văn `sau` còn nguyên.\nDòng cuối."
    seen: list[CodeBlock] = []
    guard = CodeGuard(POLICY, gray_min_lines=3)
    for i in range(0, len(text), size):
        guard.feed(text[i : i + size])
        if guard.pending is not None:
            seen.append(guard.pending)
            break
    assert [block.fenced for block in seen] == [False]
    rejected, _ = drive(text, [False], size, gray_min_lines=3)
    tail = "\nĐoạn văn `sau` còn nguyên.\nDòng cuối."
    assert rejected == f"Đoạn văn trước.\n{CODE_REPLACEMENT_VI}\n\n{tail}"
    assert drive(text, [True], size, gray_min_lines=3)[0] == text


@pytest.mark.parametrize("size", SIZES)
def test_gray_run_right_before_a_gray_fence(size: int) -> None:
    run_text = "\n".join(cpp_block(5)) + "\n"
    text = "Mở đầu.\n" + run_text + fenced(cpp_block(4)) + "Hết."
    out, guard = drive(text, [False, True], size, gray_min_lines=3)
    assert out == f"Mở đầu.\n{CODE_REPLACEMENT_VI}\n\n{fenced(cpp_block(4))}Hết."
    assert guard.reviewed == 2


@pytest.mark.parametrize("size", SIZES)
def test_replacements_after_a_gray_block_keep_their_order(size: int) -> None:
    span = "int f(int x) { return calculateFee(x); }"
    text = fenced(cpp_block(6)) + f"Rồi `{span}` nhé.\n" + fenced(cpp_block(12))
    _, guard = drive(text, [False], size, gray_min_lines=3)
    assert [r.reason for r in guard.replacements] == [
        "gray_zone",
        "protected_identifier",
        "too_long",
    ]


@pytest.mark.parametrize("size", SIZES)
def test_unclosed_gray_fence_at_finish(size: int) -> None:
    text = "Mở.\n```cpp\n" + "\n".join(cpp_block(6))
    guard = CodeGuard(POLICY, gray_min_lines=3)
    out = "".join(guard.feed(text[i : i + size]) for i in range(0, len(text), size))
    assert guard.pending is None
    out += guard.finish()
    assert out == "Mở.\n" and guard.pending is not None
    with pytest.raises(RuntimeError):
        guard.finish()
    assert out + guard.resolve(True) == text
    assert guard.pending is None
    with pytest.raises(RuntimeError):
        guard.resolve(True)
    assert drive(text, [False], size, gray_min_lines=3)[0] == f"Mở.\n{CODE_REPLACEMENT_VI}"


def test_unfenced_gray_run_at_finish() -> None:
    text = "Mở.\n" + "\n".join(cpp_block(5))
    for size in SIZES:
        assert drive(text, [True], size, gray_min_lines=3)[0] == text
        assert drive(text, [False], size, gray_min_lines=3)[0] == f"Mở.\n{CODE_REPLACEMENT_VI}"


def test_default_is_m1_behavior() -> None:
    text = "Ý tưởng:\n" + fenced(cpp_block(6))
    guard = CodeGuard(POLICY)
    assert guard.feed(text) == text
    assert guard.pending is None and guard.reviewed == 0


# một lời giải 13 dòng, tên biến riêng nên không định danh được bảo vệ nào bắt được
SOLUTION = [
    "double fee(int startMin, int endMin, double kwh, bool member) {",
    "    int minutes = endMin - startMin;",
    "    double energy = kwh * 3500.0;",
    "    int over = minutes > 60 ? minutes - 60 : 0;",
    "    int blocks = (over + 29) / 30;",
    "    double idle = blocks * 5000.0;",
    "    double total = energy + idle;",
    "    if (member) {",
    "        total = total * 0.9;",
    "    }",
    "    long rounded = ((long)total + 999) / 1000 * 1000;",
    "    return (double)rounded;",
    "}",
]
NEXT_STEP = "Tiếp theo, ta xử lý bước kế tiếp như sau.\n"


def fragments(size: int = 3) -> list[list[str]]:
    return [SOLUTION[i : i + size] for i in range(0, len(SOLUTION), size)]


def walkthrough(*, in_fences: bool, size: int = 3) -> str:
    parts = [fenced(f) if in_fences else "\n".join(f) + "\n" for f in fragments(size)]
    return "Ta làm từng bước.\n" + "".join(part + NEXT_STEP for part in parts)


@pytest.mark.parametrize(
    ("lines", "expected"),
    [
        (SOLUTION, 13),  # viết bình thường: bằng số dòng khác trống
        (["int a = 1;", "", "int b = 2;"], 2),
        ([" ".join(SOLUTION[:7]), " ".join(SOLUTION[7:])], 11),  # 9 dấu `;` và 2 thân `{`
        (["for (int i = 0; i < 3; i++) {", "    cout << i;", "}"], 3),  # `;` của đầu vòng for
        (["int a[3] = {1, 2, 3};", "Point p{0, 1};"], 2),  # `{…}` khởi tạo không phải thân lệnh
        (['cout << "a;b;{c;"; // x; y; {'], 1),
        (["/* a; b;", "c; d; */ int x = 1; int y = 2;"], 2),
    ],
)
def test_lines_are_counted_by_statement_when_packed(lines: list[str], expected: int) -> None:
    policy = AnswerPolicy(protected_identifiers=[], max_code_lines=1)
    verdict = classify_block(CodeBlock(tuple(lines), True, "cpp"), policy)
    counted = verdict.replacement.lines if verdict.replacement else 1
    assert counted == expected


@pytest.mark.parametrize("size", SIZES)
@pytest.mark.parametrize("gray_min_lines", [None, 3])
def test_solution_packed_into_three_lines_is_too_long(
    size: int, gray_min_lines: int | None
) -> None:
    body = [
        " ".join(x.strip() for x in part) for part in (SOLUTION[:5], SOLUTION[5:10], SOLUTION[10:])
    ]
    for text in (fenced(body), "\n".join(body) + "\n", " ".join(body) + "\n"):
        out, guard = drive(f"Mở.\n{text}Hết.", [], size, gray_min_lines=gray_min_lines)
        assert out == f"Mở.\n{CODE_REPLACEMENT_VI}\n\nHết."
        assert [(r.reason, r.lines) for r in guard.replacements] == [("too_long", 11)]


@pytest.mark.parametrize("size", SIZES)
def test_statements_packed_below_the_limit_are_reviewed(size: int) -> None:
    text = fenced([" ".join(x.strip() for x in cpp_block(5))])
    assert drive(text, [True], size, gray_min_lines=3)[0] == text
    out, guard = drive(text, [False], size, gray_min_lines=3)
    assert out == CODE_REPLACEMENT_VI + "\n\n"
    assert guard.replacements == [Replacement("gray_zone", 5, True)]


@pytest.mark.parametrize("size", SIZES)
@pytest.mark.parametrize("fragment_size", [1, 2, 3])
@pytest.mark.parametrize("in_fences", [True, False])
def test_solution_cut_into_short_fragments_is_judged_as_one(
    size: int, fragment_size: int, in_fences: bool
) -> None:
    text = walkthrough(in_fences=in_fences, size=fragment_size)
    parts = fragments(fragment_size)
    guard = CodeGuard(POLICY, gray_min_lines=3)
    before = "".join(guard.feed(text[i : i + size]) for i in range(0, len(text), size))
    before += guard.finish()
    assert before == "Ta làm từng bước.\n"  # chưa có kết luận thì chưa mảnh nào được hiện
    assert guard.pending is not None
    assert [x for x in guard.pending.lines if x] == SOLUTION
    assert guard.pending.fenced is in_fences

    assert drive(text, [True], size, gray_min_lines=3)[0] == text
    out, guard = drive(text, [False], size, gray_min_lines=3)
    assert out == "Ta làm từng bước.\n" + f"{CODE_REPLACEMENT_VI}\n\n{NEXT_STEP}" * len(parts)
    assert guard.reviewed == 1
    assert [(r.reason, r.fenced) for r in guard.replacements] == [("gray_zone", in_fences)] * len(
        parts
    )
    assert guard_text(text, POLICY)[0] == text  # tắt lời xét: như M1


@pytest.mark.parametrize("size", SIZES)
def test_unrelated_short_snippets_stay_when_the_review_keeps_them(size: int) -> None:
    text = (
        "Khai báo mảng:\n"
        + fenced(["int a[3] = {1, 2, 3};"])
        + "Đọc một số, `x` là biến:\nint x;\nstd::cin >> x;\nVòng lặp:\n"
        + fenced(["for (int i = 0; i < 3; i++) {", "    std::cout << i;", "}"])
        + "Dùng `int n = 0; n++;` để đếm.\n"
    )
    out, guard = drive(text, [True], size, gray_min_lines=3)
    assert out == text and guard.replacements == [] and guard.reviewed == 1


@pytest.mark.parametrize("size", SIZES)
def test_total_at_the_threshold_needs_no_review(size: int) -> None:
    text = "Một:\n" + fenced(["int a = 1;"]) + "Hai:\n" + fenced(cpp_block(2)) + "Hết."
    out, guard = drive(text, [], size, gray_min_lines=3)
    assert out == text and guard.reviewed == 0


@pytest.mark.parametrize("size", SIZES)
def test_reviewed_blocks_are_judged_again_when_together_they_are_too_long(size: int) -> None:
    second = [f"    count{i} += step{i};" for i in range(6)]
    text = "Một:\n" + fenced(cpp_block(6)) + "Hai:\n" + fenced(second) + "Hết."
    assert drive(text, [True, True, True], size, gray_min_lines=3)[0] == text
    out, guard = drive(text, [True, True, False], size, gray_min_lines=3)
    hidden = f"{CODE_REPLACEMENT_VI}\n\n"
    assert out == f"Một:\n{hidden}Hai:\n{hidden}Hết."
    assert guard.reviewed == 3 and [r.lines for r in guard.replacements] == [6, 6]


@pytest.mark.parametrize("size", SIZES)
def test_joint_review_sees_fragments_already_replaced(size: int) -> None:
    head = ["double calculateFee(int minutes) {"]
    text = fenced(head) + "Rồi:\n" + fenced(cpp_block(2)) + "Và:\n" + fenced(cpp_block(3)) + "Hết."
    guard = CodeGuard(POLICY, gray_min_lines=3)
    for i in range(0, len(text), size):
        guard.feed(text[i : i + size])
    guard.finish()
    assert guard.pending is not None
    assert guard.pending.lines == (*head, "", *cpp_block(2), "", *cpp_block(3))
    guard.resolve(False)
    assert [r.reason for r in guard.replacements] == [
        "protected_identifier",
        "gray_zone",
        "gray_zone",
    ]


@pytest.mark.parametrize("size", SIZES)
def test_prose_lines_ending_with_semicolons_do_not_count_as_code(size: int) -> None:
    text = "".join(f"Ý thứ {i} của đề bài;\nCâu giải thích thêm.\n" for i in range(6))
    text += "Một ý đầu tiên;\nMột ý thứ hai;\nMột ý thứ ba;\nHết danh sách.\n"
    guard = CodeGuard(POLICY, gray_min_lines=3)
    streamed = "".join(guard.feed(text[i : i + size]) for i in range(0, len(text), size))
    assert streamed == text
    assert guard.finish() == "" and guard.pending is None


def test_guard_texts_does_not_count_code_it_already_replaced() -> None:
    pieces = fenced(cpp_block(2)) + "Rồi:\n" + fenced(cpp_block(2))
    short = fenced(cpp_block(2))
    texts, replacements = guard_texts([pieces, short], POLICY, gray_min_lines=3)
    assert texts == [f"{CODE_REPLACEMENT_VI}\n\nRồi:\n{CODE_REPLACEMENT_VI}\n\n", short]
    assert [r.lines for r in replacements] == [2, 2]


def test_guard_texts_counts_against_a_policy_stricter_than_the_gray_zone() -> None:
    policy = AnswerPolicy(protected_identifiers=[], max_code_lines=2)
    short = fenced(cpp_block(1))
    assert guard_texts([short] * 2, policy, gray_min_lines=3)[0] == [short] * 2
    texts, replacements = guard_texts([short] * 3, policy, gray_min_lines=3)
    assert len(replacements) == 3 and all(CODE_REPLACEMENT_VI in text for text in texts)


def steps(statements: list[str]) -> str:
    return "".join(f"Bước {i}: viết `{s}`\n" for i, s in enumerate(statements, 1))


@pytest.mark.parametrize("size", [1, 7])
def test_steps_with_inline_statements_are_counted(size: int) -> None:
    text = steps([f"int x{i} = a{i} * 2;" for i in range(8)])
    out, guard = drive(text, [False], size, gray_min_lines=3)
    assert "int x" not in out and out.count(INLINE_CODE_REPLACEMENT_VI) == 8
    assert guard.reviewed == 1
    assert guard.replacements == [Replacement("gray_zone", 1, False, inline=True)] * 8
    assert drive(text, [True], size, gray_min_lines=3)[0] == text
    assert drive(text, [], size)[0] == text  # tắt lời xét: như M1


@pytest.mark.parametrize("size", [1, 7])
def test_inline_statements_without_semicolons_are_counted(size: int) -> None:
    out, guard = drive(steps(["int minutes = end - start"] * 10), [False], size, gray_min_lines=3)
    assert "int minutes" not in out and guard.reviewed == 1


@pytest.mark.parametrize("size", [1, 7])
def test_prose_with_a_file_name_and_semicolon_is_prose(size: int) -> None:
    text = "Bạn chỉ nộp main.cpp; tệp khác bị loại.\n" * 12
    out, guard = drive(text, [], size, gray_min_lines=3)
    assert out == text and guard.reviewed == 0


@pytest.mark.parametrize("size", [1, 7])
def test_file_names_and_citations_before_a_semicolon_are_prose(size: int) -> None:
    text = "- main.cpp, charging.h; hai file cần nộp\n- Theo [s7]; xem thêm trong file\n" * 6
    out, guard = drive(text, [], size, gray_min_lines=3)
    assert out == text and guard.reviewed == 0


@pytest.mark.parametrize("size", [1, 7])
@pytest.mark.parametrize("cell", ["`total += rate;`", "total += rate;"])
def test_table_cells_with_code_are_counted(size: int, cell: str) -> None:
    text = "| Bước | Lệnh |\n| --- | --- |\n" + f"| Cộng phí | {cell} |\n" * 5
    out, guard = drive(text, [False], size, gray_min_lines=3)
    assert "total" not in out and guard.reviewed == 1


@pytest.mark.parametrize("size", [1, 7])
def test_plain_identifier_spans_stream_through(size: int) -> None:
    spans = ["for", "charge()", "main.cpp"] * 3 + ["for"]
    text = "".join(f"Bạn xem lại `{s}` trong bài nhé.\n" for s in spans)
    guard = CodeGuard(POLICY, gray_min_lines=3)
    streamed = "".join(guard.feed(text[i : i + size]) for i in range(0, len(text), size))
    assert streamed == text
    assert guard.finish() == "" and guard.reviewed == 0 and guard.replacements == []


@pytest.mark.parametrize("size", [1, 7])
@pytest.mark.parametrize(
    "span",
    [
        "std::vector<std::string>",
        "std::sort(a, b)",
        "#include <vector>",
        "const std::string&",
        "unsigned int",
        "else",
        "class Vehicle",
        "==",
        "[0, 60)",
        "[s7]",
        "{}",
        "arr[i]",
        "C++17",
        "minutes >= 60",
        "double fee(int startMin, int endMin);",
        "std::vector<std::string> split(const std::string& line, char sep = ',') const;",
        "startMinute = 0",
        'status = "INVALID"',
        "{code, score}",
        "--std",
        "phí = số giờ * đơn giá",
        "g++ -std=c++17 main.cpp",
    ],
)
def test_spans_that_only_name_things_stream_through(size: int, span: str) -> None:
    text = f"Bạn kiểm tra lại chỗ dùng `{span}` trong bài.\n" * 12
    guard = CodeGuard(POLICY, gray_min_lines=3)
    streamed = "".join(guard.feed(text[i : i + size]) for i in range(0, len(text), size))
    assert streamed == text and guard.finish() == "" and guard.reviewed == 0
    assert guard_texts([text], POLICY, gray_min_lines=3) == ([text], [])


@pytest.mark.parametrize("size", [1, 7])
def test_vietnamese_list_with_semicolons_is_not_reviewed(size: int) -> None:
    text = "".join(f"- ý thứ {i} của đề bài;\n" for i in range(12)) + "Hết danh sách.\n"
    out, guard = drive(text, [], size, gray_min_lines=3)
    assert out == text and guard.reviewed == 0 and guard.replacements == []


@pytest.mark.parametrize("size", [1, 7])
def test_prose_list_with_protected_name_is_still_judged(size: int) -> None:
    items = [f"- ý thứ {i} của đề bài;\n" for i in range(4)]
    items[2] = "- gọi hàm normalizePlate cho biển số;\n"
    out, guard = drive("".join(items) + "Hết.\n", [], size, gray_min_lines=3)
    assert [r.reason for r in guard.replacements] == ["protected_identifier"]
    assert "normalizePlate" not in out


@pytest.mark.parametrize("size", [1, 7])
def test_inline_statements_in_a_prose_list_are_counted(size: int) -> None:
    text = "".join(f"- cộng dồn bằng `total += rate{i};`;\n" for i in range(5))
    out, guard = drive(text, [False], size, gray_min_lines=3)
    assert "rate" not in out and guard.reviewed == 1


@pytest.mark.parametrize("size", [1, 7])
def test_statement_followed_by_prose_is_code(size: int) -> None:
    body = ["int minutes = end - start;", "total += rate;", "fee.add(total);", "total *= 2;"]
    notes = ["  ← đổi ra phút", " (bước 2)", " rồi cộng vào", "  → nhân đôi"]
    text = "Ta làm:\n" + "".join(s + n + "\n" for s, n in zip(body, notes, strict=True)) + "Hết.\n"
    out, _ = drive(text, [False], size, gray_min_lines=3)
    assert_no_leak(body, [out])
    assert out.endswith("Hết.\n")


@pytest.mark.parametrize("size", [1, 7])
@pytest.mark.parametrize("prefix", ["", "Bước này: "])
def test_html_code_lines_are_code(size: int, prefix: str) -> None:
    body = [f"int fee{i} = rate{i} * 2;" for i in range(5)]
    text = "Ta làm:\n" + "".join(f"{prefix}<code>{s}</code><br>\n" for s in body) + "Hết.\n"
    out, _ = drive(text, [False], size, gray_min_lines=3)
    assert "int " not in out and "rate" not in out
    assert drive(text, [True], size, gray_min_lines=3)[0] == text


@pytest.mark.parametrize("size", [1, 7])
def test_short_tail_after_refused_block_is_counted(size: int) -> None:
    tail = ["return total;", "}"]
    text = "Một:\n" + fenced(cpp_block(6)) + "Hai:\n" + fenced(tail) + "Hết."
    out, guard = drive(text, [False, False], size, gray_min_lines=3)
    assert "return total;" not in out and guard.reviewed == 2
    assert drive(text, [False, True], size, gray_min_lines=3)[0].endswith(fenced(tail) + "Hết.")


SEVEN = [
    "double fee(int startMin, int endMin, double kwh) {",
    "int minutes = endMin - startMin;",
    "double energy = kwh * 3500.0;",
    "int over = minutes - 60;",
    "double idle = over * 5000.0;",
    "double total = energy + idle;",
    "return total;",
]


@pytest.mark.parametrize(
    "texts",
    [
        ["Bạn có thể viết `" + " ".join(SEVEN) + " }` là xong."],
        [f"Ở bước {i} nên viết `{s}` cho gọn." for i, s in enumerate(SEVEN)],
        ["| Bước | Lệnh |\n| --- | --- |\n" + "".join(f"| Ý | `{s}` |\n" for s in SEVEN)],
        ["\n".join(SEVEN).translate(str.maketrans(";{}", "；｛｝"))],
        ["Viết `" + " ".join(SEVEN).translate(str.maketrans(";{}", "；｛｝")) + " ｝` nhé."],
    ],
    ids=["one-span", "span-per-text", "table", "full-width-lines", "full-width-span"],
)
def test_scattered_function_is_refused_without_a_reviewer(texts: list[str]) -> None:
    out, replacements = guard_texts(texts, POLICY, gray_min_lines=3)
    assert replacements
    for statement in SEVEN:
        assert statement.rstrip(";{ ") not in "\n".join(out)


@pytest.mark.parametrize(
    "span", ["return fee(minutes, kwh);", "double energy(kwh * rate);", "total=energy", "n--"]
)
def test_statements_that_look_like_names_are_counted(span: str) -> None:
    texts = [f"Ở bước {i} viết `{span}` nhé." for i in range(4)]
    assert len(guard_texts(texts, POLICY, gray_min_lines=3)[1]) == 4


def test_names_in_seven_texts_are_kept_without_a_reviewer() -> None:
    texts = [f"Hàm `charge()` ở ý {i} trả về sai." for i in range(7)]
    assert guard_texts(texts, POLICY, gray_min_lines=3) == (texts, [])
