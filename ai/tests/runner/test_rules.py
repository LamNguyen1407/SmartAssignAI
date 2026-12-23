import multiprocessing
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from pipelines.isolation import (
    ChildDied,
    ChildFailed,
    ChildMemoryError,
    ChildRaised,
    ChildTimeout,
    IsolatedCalls,
)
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


@pytest.mark.parametrize(
    ("source", "line"),
    [
        pytest.param(b"\xef\xbb\xbf#include <map>\n", 1, id="bom"),
        pytest.param(b"int a;\n\0#include <map>\n", 2, id="nul-before-hash"),
        pytest.param(b"#\0include <map>\n", 1, id="nul-after-hash"),
        pytest.param(b"int a;\r#include <map>\r", 2, id="lone-cr"),
        pytest.param(b"// x\r#include <map>\n", 2, id="lone-cr-after-comment"),
        pytest.param(b"int a;\r\n#inc\\\rlude <map>\r\n", 2, id="lone-cr-splice"),
    ],
)
def test_include_is_found_after_input_cleanup(source: bytes, line: int) -> None:
    """GCC bỏ BOM, coi NUL là khoảng trắng và CR đứng một mình là hết dòng."""
    result = check(source)
    assert result.ok is False
    assert result.violations == [
        RuleViolation(code="banned_include", file="charging.cpp", line=line, detail="<map>")
    ]


def test_banned_word_after_lone_cr_comment() -> None:
    assert check(b'// x\rvoid f(){ printf("x"); }\n').violations == [banned("rule:no_output", 2)]


def test_bom_file_with_allowed_includes_is_ok() -> None:
    result = check(b'\xef\xbb\xbf#include "charging.h"\r\n#include <cmath>\r\n')
    assert result.ok is True
    assert result.violations == []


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


@pytest.mark.parametrize("word", ["goto", "new", "delete", "size_t", "NULL"])
def test_banned_word_matches_keywords_and_type_names(word: str) -> None:
    source = b"void f(){ size_t n; goto end; end: delete new int; p = NULL; }\n// " + word.encode()
    rules = CheckRules(banned_patterns=[word])
    assert check(source, rules).violations == [banned(word, 1)]


def test_output_inside_macro_body() -> None:
    result = check(b"#define OUT std::cout\n#define LOG(x) printf(x)\n")
    assert result.violations == [banned("rule:no_output", 1), banned("rule:no_output", 2)]


@pytest.mark.parametrize("unit", [b"[[a", b"#include<"])
def test_hostile_file_is_reported_and_blocks_build(unit: bytes) -> None:
    result = check(unit * (LIMIT // len(unit)))
    assert result.violations == [timed_out("charging.cpp")]
    assert blocks_build(result) is True


def parent_must_not_parse(*args: object, **kwargs: object) -> None:
    raise AssertionError("tiến trình cha không được phân tích file")


def test_hostile_files_do_not_starve_the_others(monkeypatch: pytest.MonkeyPatch) -> None:
    # `spawn` nạp lại module nên chỉ tiến trình cha thấy bản vá.
    monkeypatch.setattr("runner.rules.parse_cpp", parent_must_not_parse)
    names = ["a.cpp", "b.cpp", "c.cpp", "d.cpp"]
    submitted = {
        "a.cpp": b"#include <map>\n",
        "b.cpp": b"[[a" * (LIMIT // 3),
        "c.cpp": b"#include<" * (LIMIT // 9),
        "d.cpp": b"\nint main(){}\n",
    }
    result = check_rules(submitted, names, SAMPLE_RULES, max_file_bytes=LIMIT)
    assert [(v.code, v.file, v.line) for v in result.violations] == [
        ("banned_include", "a.cpp", 1),
        ("analysis_timeout", "b.cpp", None),
        ("analysis_timeout", "c.cpp", None),
        ("banned_pattern", "d.cpp", 2),
    ]
    assert multiprocessing.active_children() == []


@pytest.mark.parametrize("failure", [ChildTimeout(), ChildMemoryError(), ChildDied()])
def test_lost_child_is_an_analysis_timeout(
    monkeypatch: pytest.MonkeyPatch, failure: ChildFailed
) -> None:
    calls: list[float] = []

    def call(self: IsolatedCalls, *args: object, timeout_s: float) -> object:
        calls.append(timeout_s)
        if args[0] == b"bad":
            raise failure
        return []

    monkeypatch.setattr(IsolatedCalls, "call", call)
    submitted = {"a.cpp": b"bad", "b.cpp": b"good"}
    result = check_rules(submitted, ["a.cpp", "b.cpp"], SAMPLE_RULES, max_file_bytes=LIMIT)
    assert result.violations == [timed_out("a.cpp")]
    assert calls.count(1.0) == 2


def test_bug_in_the_analysis_is_not_blamed_on_the_student(monkeypatch: pytest.MonkeyPatch) -> None:
    def call(self: IsolatedCalls, *args: object, timeout_s: float) -> object:
        raise ChildRaised("KeyError")

    monkeypatch.setattr(IsolatedCalls, "call", call)
    with pytest.raises(ChildRaised):
        check(b"int x;\n")


def test_child_gets_the_memory_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    limits: list[int | None] = []
    original = IsolatedCalls.__init__

    def init(self: IsolatedCalls, target: Any, *, max_memory_mb: int | None) -> None:
        limits.append(max_memory_mb)
        original(self, target, max_memory_mb=max_memory_mb)

    monkeypatch.setattr(IsolatedCalls, "__init__", init)
    assert check(b"int x;\n").ok is True
    assert limits == [256]


HUNGRY_JOB = """
import resource, sys
from runner.models import CheckRules
from runner.rules import check_rules

def peak_mb():
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak / 1024 if sys.platform == "linux" else peak / 1024**2

if __name__ == "__main__":
    unit = sys.argv[1].encode()
    submitted = {"a.cpp": unit * (262_144 // len(unit))}
    before = peak_mb()
    result = check_rules(submitted, ["a.cpp"], CheckRules(), max_file_bytes=262_144)
    print(peak_mb() - before, *[item.code for item in result.violations])
"""


@pytest.mark.parametrize("unit", ["x<", "x<y,", "[[a", "#include<"])
def test_runner_memory_stays_bounded(unit: str, tmp_path: Path) -> None:
    script = tmp_path / "hungry_job.py"
    script.write_text(HUNGRY_JOB, "utf-8")
    # Tiến trình riêng để mức đỉnh RAM không lẫn với test khác.
    done = subprocess.run(
        [sys.executable, str(script), unit],
        env={**os.environ, "PYTHONPATH": str(Path(__file__).parents[2])},
        capture_output=True,
        text=True,
        timeout=60,
        check=True,
    )
    growth_mb, *codes = done.stdout.split()
    assert float(growth_mb) < 32
    if sys.platform == "linux" or unit in ("[[a", "#include<"):
        assert codes == ["analysis_timeout"]
    else:
        # macOS không cưỡng chế trần RAM: `x<` xong sát hạn 1 giây.
        assert codes in ([], ["analysis_timeout"])


def timed_out(name: str) -> RuleViolation:
    return RuleViolation(code="analysis_timeout", file=name, line=None, detail=name)


def test_files_after_the_job_deadline_are_not_analysed() -> None:
    result = check_rules(
        {"a.cpp": b"int x;\n"},
        ["a.cpp"],
        SAMPLE_RULES,
        max_file_bytes=LIMIT,
        deadline=10.0,
        clock=lambda: 10.0,
    )
    assert result.violations == [timed_out("a.cpp")]


def test_violations_are_capped_but_blocking_ones_kept() -> None:
    submitted = {"a.cpp": b"cout;\n" * 500, "c.cpp": b"#include <map>\n"}
    result = check_rules(submitted, ["a.cpp", "b.cpp", "c.cpp"], SAMPLE_RULES, max_file_bytes=LIMIT)
    assert len(result.violations) == 100
    assert [(v.file, v.line) for v in result.violations[:99]] == [
        ("a.cpp", line) for line in range(1, 100)
    ]
    assert (result.violations[99].code, result.violations[99].file) == ("missing_file", "b.cpp")
    assert blocks_build(result) is True


def test_long_detail_is_cut() -> None:
    [violation] = check(b"#include <" + b"x" * 5000 + b">\n").violations
    assert violation.detail == "<" + "x" * 199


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
