import contextlib
import time

import pytest

from cpp.parse import AnalysisTimeout, Include, Symbol, parse_cpp
from cpp.scan import Scan


def definition_names(source: bytes) -> list[str]:
    return [symbol.name for symbol in parse_cpp(source).function_definitions()]


def test_includes_keep_delimiters_and_kind() -> None:
    source = parse_cpp(b'#include <vector>\n#include "charging.h"\n')
    assert source.includes() == [
        Include("<vector>", 1, True),
        Include('"charging.h"', 2, False),
    ]
    assert source.has_error is False


@pytest.mark.parametrize(
    "source",
    [
        b"// #include <map>\n",
        b"/* #include <map> */\n",
        b"/*\n#include <map>\n*/\n",
        b'const char* s = "#include <map>";\n',
        b'auto r = R"(#include <map>)";\n',
        b'auto r = R"(\n#include <map>\n)";\n',
    ],
)
def test_include_in_comment_or_string_ignored(source: bytes) -> None:
    assert parse_cpp(source).includes() == []


@pytest.mark.parametrize(
    ("source", "names"),
    [
        (b"int main(){}", ["main"]),
        (b"main(){}", ["main"]),
        (b"int (main)(){}", ["main"]),
        (b"namespace n { int main(){ return 0; } }", ["main"]),
        (b"void A::main(){}", ["A::main"]),
        (b"int main();", []),
        (b"int *const& find(int a){}", ["find"]),
    ],
)
def test_function_definitions(source: bytes, names: list[str]) -> None:
    assert definition_names(source) == names


def test_member_defined_inside_class_is_marked() -> None:
    source = parse_cpp(b"struct A {\n  void main(){}\n};\nint main(){}\n")
    assert source.function_definitions() == [
        Symbol("main", 2, in_class=True),
        Symbol("main", 4),
    ]


def test_identifiers_skip_comments_and_strings() -> None:
    source = parse_cpp(b'std::cout << 1; // printf\nconst char* t = "cerr";\n')
    assert source.identifiers({"cout", "printf", "cerr"}) == [Symbol("cout", 1)]


def test_words_are_every_token_outside_comments_and_strings() -> None:
    source = parse_cpp(
        b"#ifdef FLAG // note\n#define OFF __lsan_disable()\n#endif\n"
        b'auto a = "text"; auto b = R"(raw goto)"; /* block */\n'
        b"__attribute__((no_sanitize(\"address\"))) int f\\\noo() { return 'c'; }\n"
    )
    assert source.words() == {
        *("FLAG", "OFF", "__lsan_disable", "auto", "a", "b"),
        *("__attribute__", "no_sanitize", "int", "foo", "return"),
    }


def test_syntax_error_still_parsed() -> None:
    source = parse_cpp(b"#include <map>\nint f( {")
    assert source.has_error is True
    assert [include.path for include in source.includes()] == ["<map>"]


def test_macro_hidden_main_is_a_known_limit() -> None:
    # S2 bắt ca này bằng lỗi liên kết trùng `main`.
    assert "main" not in definition_names(b"#define M main\nint M(){ return 0; }")


MACRO_BODY = b"#define OUT std::cout\n#define LOG(x) std::cerr << x // printf\n"


@pytest.mark.parametrize(
    ("source", "line"),
    [
        (b"int a;\n#include_next <map>\n", 2),
        (b"int a;\n#import <map>\n", 2),
        (b"int a;\n%:include <map>\n", 2),
        (b"int a;\n#inc\\\nlude <map>\n", 2),
        (b"int a;\n#include \\  \r\n<map>\n", 2),
        (b"/* x *\\\n/\n#include <map>\n/* */\n", 3),
        (b"/* a */ # /* b */ include /* c */ <map>\n", 1),
        (b"#define X 1 /* \n */\n#include<map> // c\n", 3),
    ],
)
def test_every_spelling_of_include(source: bytes, line: int) -> None:
    assert parse_cpp(source).includes() == [Include("<map>", line, True)]


def test_include_through_macro_reports_the_macro() -> None:
    source = parse_cpp(b"#define H <map>\n#include H // x\n")
    assert source.includes() == [Include("H", 2, False)]


def test_hash_inside_a_line_is_not_a_directive() -> None:
    assert parse_cpp(b"#define S(x) #x\nint a; #include <map>\n").includes() == []


def test_words_in_macro_bodies_and_across_spliced_lines() -> None:
    source = parse_cpp(MACRO_BODY + b"int x;\nstd::co\\\nut << 1;\nint z;\nprintf;\n")
    assert source.identifiers({"cout", "cerr", "printf"}) == [
        Symbol("cout", 1),
        Symbol("cerr", 2),
        Symbol("cout", 4),
        Symbol("printf", 7),
    ]


def test_words_include_keywords_and_type_names() -> None:
    source = parse_cpp(
        b"void f(){ size_t n = 0; goto end; end: delete new int; int* p = NULL; }\n"
        b"// goto\n#if 1\nint xgoto, goto1;\n#endif\n"
    )
    names = ["size_t", "goto", "delete", "new", "NULL"]
    assert source.identifiers(names) == [Symbol(name, 1) for name in names]
    # Tên chỉ thị không phải từ khoá của chương trình.
    assert source.identifiers({"if"}) == []


@pytest.mark.parametrize(
    "literal",
    [
        b'"a \\" goto"',
        b"'\\''",
        b'u8"goto"',
        b'R"x(" goto )" )x"',
        # Trong raw string, dấu nối dòng là chữ thường: `)\⏎"` không đóng chuỗi.
        b'R"(a)\\\n" goto )"',
        b"1'000'000",
    ],
)
def test_literals_hide_words_but_not_what_follows(literal: bytes) -> None:
    source = parse_cpp(b"auto a = " + literal + b"; goto x;\n")
    line = 1 + literal.count(b"\n")
    assert source.identifiers({"goto"}) == [Symbol("goto", line)]


def test_main_hidden_by_spliced_comment_end() -> None:
    source = parse_cpp(b"/* x *\\\n/\nint ma\\\nin(){}\n/* */\n")
    assert source.function_definitions() == [Symbol("main", 3)]


HOSTILE_UNITS = [b"[[a", b"[[a ", b"#include<"]


@pytest.mark.parametrize("unit", HOSTILE_UNITS)
def test_hostile_file_runs_out_of_budget(unit: bytes) -> None:
    started = time.monotonic()
    with pytest.raises(AnalysisTimeout):
        parse_cpp(unit * (262_144 // len(unit)))
    # Không giới hạn thì mất 15 giây trở lên và tới 12 GB; trần dưới đây chỉ là chốt chặn.
    assert time.monotonic() - started < 10


@pytest.mark.parametrize("unit", HOSTILE_UNITS)
def test_parser_stops_when_the_clock_says_so(unit: bytes) -> None:
    ticks = 0

    def clock() -> float:
        nonlocal ticks
        ticks += 1
        return ticks * 0.02

    with pytest.raises(AnalysisTimeout):
        parse_cpp(unit * (262_144 // len(unit)), budget_s=1.0, clock=clock)
    assert ticks <= 53


@pytest.mark.parametrize(
    "unit", [b"{", b"x<", b"'", b'"', b'R"(', b"/*", b"\\\n", b"# ", b"(a)(", b"\\ "]
)
def test_hostile_nesting_stays_fast(unit: bytes) -> None:
    # Vài ca xong ngay trong hạn; máy chậm thì hết hạn. Cả hai đều là dừng sớm.
    data = unit * (262_144 // len(unit))
    started = time.monotonic()
    with contextlib.suppress(AnalysisTimeout):
        source = parse_cpp(data)
        source.includes()
        source.function_definitions()
        source.identifiers({"cout"})
    assert time.monotonic() - started < 10


def test_large_ordinary_file_is_within_budget() -> None:
    unit = b"int f(int a) { // note\n  int b = a + 1;\n  return b;\n}\n"
    source = parse_cpp(unit * (262_144 // len(unit)))
    assert len(source.function_definitions()) == 262_144 // len(unit)


@pytest.mark.parametrize(
    ("source", "wanted"),
    [
        (b"int a; // x\nint b;\n", b"int a;     \nint b;\n"),
        (b"int/* x\n y */a;", b"int    \n     a;"),
        (b"a // x \\\n y\nb", b"a       \n  \nb"),
        (b"a // x \\ \r\n y\r\nb", b"a         \n   \nb"),
        (b"a /\\\n/ x\nb", b"a   \n   \nb"),
        (b"a /\\\n* x *\\\n/ b", b"a   \n      \n  b"),
        (b"a /* x", b"a     "),
        (b'char* s = "// x"; // y', b'char* s = "// x";     '),
        (b"char c = '\"'; // y", b"char c = '\"';     "),
        (b'auto r = R"(\n// x\n/* y)"; // z', b'auto r = R"(\n// x\n/* y)";     '),
        (b"# /* a */ include /* b */ <x//y> // c", b"#         include         <x//y>     "),
        (b"#define A 1 // x\n#include /* y */ A", b"#define A 1     \n#include         A"),
    ],
)
def test_without_comments_keeps_every_position(source: bytes, wanted: bytes) -> None:
    assert Scan(source, lambda: None).without_comments() == wanted
    assert len(wanted) == len(source) and wanted.count(b"\n") == source.count(b"\n")
