import time

import pytest

from cpp.parse import Include, Symbol, parse_cpp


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


def test_syntax_error_still_parsed() -> None:
    source = parse_cpp(b"#include <map>\nint f( {")
    assert source.has_error is True
    assert [include.path for include in source.includes()] == ["<map>"]


def test_macro_hidden_main_is_a_known_limit() -> None:
    # S2 bắt ca này bằng lỗi liên kết trùng `main`.
    assert "main" not in definition_names(b"#define M main\nint M(){ return 0; }")


@pytest.mark.parametrize("unit", [b"{", b"x<"])
def test_hostile_nesting_stays_fast(unit: bytes) -> None:
    # Truy vấn `QueryCursor` trên hai đầu vào này mất hơn 30 giây (bậc hai theo cỡ file).
    data = unit * (262_144 // len(unit))
    started = time.monotonic()
    source = parse_cpp(data)
    source.includes()
    source.function_definitions()
    source.identifiers({"cout"})
    assert time.monotonic() - started < 15
