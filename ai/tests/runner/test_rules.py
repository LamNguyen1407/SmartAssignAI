import pytest

from runner.models import CheckRules, RulesResult, RuleViolation
from runner.rules import blocks_build, check_rules

LIMIT = 262_144
ALLOWED = ["<iostream>", "<fstream>", "<string>", "<cmath>", "<iomanip>", '"charging.h"']
SAMPLE_RULES = CheckRules(
    allowed_includes=ALLOWED, banned_patterns=["rule:no_main", "rule:no_output"]
)


def check(source: bytes, rules: CheckRules = SAMPLE_RULES) -> RulesResult:
    return check_rules({"charging.cpp": source}, ["charging.cpp"], rules, max_file_bytes=LIMIT)


def banned(detail: str, line: int) -> RuleViolation:
    return RuleViolation(code="banned_pattern", file="charging.cpp", line=line, detail=detail)


def test_clean_file_ok() -> None:
    result = check(b'#include "charging.h"\n#include <cmath>\nint f(int a){ return a; }\n')
    assert result.ok is True
    assert result.violations == []
    assert blocks_build(result) is False


def test_banned_include_reports_line_and_path() -> None:
    result = check(b'#include "charging.h"\n\n#include <vector>\n')
    assert result.ok is False
    assert result.violations == [
        RuleViolation(code="banned_include", file="charging.cpp", line=3, detail="<vector>")
    ]
    assert blocks_build(result) is False


def test_quote_and_angle_are_distinct() -> None:
    assert check(b'#include "charging.h"\n').ok is True
    assert [v.detail for v in check(b"#include <charging.h>\n").violations] == ["<charging.h>"]


def test_comment_string_rawstring_not_flagged() -> None:
    source = b"""// #include <map>
/* std::cout << 1; */
const char* a = "int main()";
const char* b = R"(std::cout)";
"""
    assert check(source).violations == []


def test_no_main_rule() -> None:
    assert check(b"\nint main(){}\n").violations == [banned("rule:no_main", 2)]
    assert check(b"namespace n { int main(){} }\n").violations == [banned("rule:no_main", 1)]
    assert check(b"void A::main(){}\n").violations == []
    assert check(b"struct A { void main(){} };\n").violations == []


def test_no_output_rule() -> None:
    result = check(b'void f(int x){\n  std::cerr << x << x;\n  printf("x");\n}\n')
    assert result.violations == [banned("rule:no_output", 2), banned("rule:no_output", 3)]


def test_one_violation_per_rule_and_line() -> None:
    result = check(b"void f(){ std::cout << 1; std::cerr << 2; }\n")
    assert result.violations == [banned("rule:no_output", 1)]


def test_violations_sorted_by_line() -> None:
    result = check(b"int main(){}\n#include <map>\nint x = printf;\n")
    assert [(v.line, v.detail) for v in result.violations] == [
        (1, "rule:no_main"),
        (2, "<map>"),
        (3, "rule:no_output"),
    ]


def test_identifier_rule() -> None:
    rules = CheckRules(banned_patterns=["goto_label_x"])
    assert check(b"int goto_label_x = 1;\n", rules).violations == [banned("goto_label_x", 1)]
    assert check(b"// goto_label_x\n", rules).violations == []


def test_missing_and_too_large() -> None:
    def codes(submitted: dict[str, bytes], oversized: tuple[str, ...] = ()) -> list[RuleViolation]:
        result = check_rules(
            submitted, ["charging.cpp"], SAMPLE_RULES, max_file_bytes=LIMIT, oversized=oversized
        )
        assert result.ok is False
        assert blocks_build(result) is True
        return result.violations

    missing = codes({})
    assert missing == [
        RuleViolation(code="missing_file", file="charging.cpp", line=None, detail="charging.cpp")
    ]
    # File quá cỡ không được phân tích: không có vi phạm include kèm theo.
    too_large = codes({"charging.cpp": b"#include <map>\n" * 20_000})
    assert [(v.code, v.file, v.line) for v in too_large] == [
        ("file_too_large", "charging.cpp", None)
    ]
    assert codes({}, oversized=("charging.cpp",)) == too_large


def test_unlisted_files_ignored() -> None:
    submitted = {"charging.cpp": b"int x;\n", "notes.cpp": b"#include <map>\n"}
    result = check_rules(submitted, ["charging.cpp"], SAMPLE_RULES, max_file_bytes=LIMIT)
    assert result.violations == []


def test_files_follow_submit_order() -> None:
    submitted = {"a.cpp": b"#include <map>\n", "b.h": b"#include <set>\n"}
    result = check_rules(submitted, ["b.h", "a.cpp"], SAMPLE_RULES, max_file_bytes=LIMIT)
    assert [v.file for v in result.violations] == ["b.h", "a.cpp"]


@pytest.mark.parametrize("source", [b"#include <map>\n", b'#include "x.h"\n'])
def test_empty_allowed_list_skips_include_check(source: bytes) -> None:
    assert check(source, CheckRules()).violations == []


def test_syntax_error_is_not_a_violation() -> None:
    assert check(b"int f( {").ok is True
