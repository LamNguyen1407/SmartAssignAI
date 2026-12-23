import multiprocessing
import time

import pytest

from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.sample_assignment import REFERENCE_SOLUTION
from pipelines.isolation import ChildTimeout
from runner.metrics import measure_functions, measure_functions_isolated
from runner.models import FunctionMetric

FAULTS = FIXTURES_DIR / "sample-solutions" / "static-faults"
HIGH_CCN = (FAULTS / "high-ccn" / "charging.cpp").read_text("utf-8")


def measure(source: str, max_functions: int = 200) -> list[FunctionMetric]:
    return measure_functions({"charging.cpp": source}, max_functions=max_functions)


def highest(functions: list[FunctionMetric]) -> FunctionMetric:
    return max(functions, key=lambda item: item.ccn)


def small_functions(count: int) -> str:
    return "".join(f"int f{number}() {{ return {number}; }}\n" for number in range(count))


def test_counts_logical_operators() -> None:
    source = "int f(int a, int b) { if (a && b) return 1; for (;;) { if (a) break; } return 0; }"
    assert measure(source) == [
        FunctionMetric(file="charging.cpp", name="f", start_line=1, end_line=1, ccn=5, nloc=1)
    ]


def test_reference_solution_functions() -> None:
    functions = measure(REFERENCE_SOLUTION.read_text("utf-8"))
    names = {item.name for item in functions}
    assert {"normalizePlate", "calculateFee", "readSessions"} <= names
    assert all(1 <= item.ccn < 15 for item in functions), functions
    assert all(item.start_line <= item.end_line and item.nloc >= 1 for item in functions)


def test_high_ccn_fixture() -> None:
    worst = highest(measure(HIGH_CCN))
    assert worst.name == "calculateFee" and worst.ccn >= 15


@pytest.mark.parametrize(
    "note",
    ["#lizard forgive", "#lizard forgives(length)", "#lizard forgive global", "GENERATED CODE"],
)
@pytest.mark.parametrize(
    "form",
    [
        "// {}",
        "/* {} */",
        "# /* {} */ include <cmath>",
        'const char* note = R"x(" // {}\n)x";',
        'const char* note = "\\" // {}";',
        "const int big = 1'000; const char* note = \"' // {}\";",
    ],
)
def test_comments_cannot_hide_a_function(note: str, form: str) -> None:
    line = form.format(note)
    head = "int calculateFee("
    body = "energyKwh, bool isMember) {\n"
    source = f"{line}\n" + HIGH_CCN.replace(body, f"{body}{line}\n", 1)
    worst = highest(measure(source))
    assert worst.name == "calculateFee" and worst.ccn >= 15
    assert source.splitlines()[worst.start_line - 1].startswith(head)


def test_long_scope_names_are_cut() -> None:
    """lizard ghép tên lớp vào tên từng hàm: 200 hàm × 100 KB vượt 16 MB của MongoDB."""
    functions = measure("struct " + "N" * 5_000 + " {\n" + small_functions(3) + "};\n")
    assert [item.name for item in functions] == ["N" * 200] * 3
    assert [item.start_line for item in functions] == [2, 3, 4]


def test_broken_syntax_does_not_raise() -> None:
    source = (FAULTS / "syntax-error" / "charging.cpp").read_text("utf-8")
    assert "calculateFee" in {item.name for item in measure(source)}


@pytest.mark.parametrize("source", ["", "}}}}", "int f(", '"', "/*", "#if", "\0\ufffd"])
def test_garbage_does_not_raise(source: str) -> None:
    measure(source)


def test_cap() -> None:
    assert len(measure(small_functions(300))) == 200
    functions = measure(small_functions(250) + HIGH_CCN)
    assert len(functions) == 200 and highest(functions).ccn >= 15
    assert [item.start_line for item in functions] == sorted(item.start_line for item in functions)


def test_cap_keeps_file_order() -> None:
    sources = {"b.cpp": small_functions(3), "a.cpp": small_functions(3)}
    functions = measure_functions(sources, max_functions=4)
    assert [(item.file, item.start_line) for item in functions] == [
        *(("a.cpp", line) for line in (1, 2, 3)),
        ("b.cpp", 1),
    ]


def test_isolated_timeout_kills_the_child() -> None:
    started = time.monotonic()
    with pytest.raises(ChildTimeout):
        measure_functions_isolated({"a.cpp": HIGH_CCN}, max_functions=200, timeout_s=0.01)
    assert time.monotonic() - started < 10
    assert multiprocessing.active_children() == []


def test_isolated_returns_the_same_functions() -> None:
    sources = {"charging.cpp": HIGH_CCN}
    isolated = measure_functions_isolated(sources, max_functions=200, timeout_s=60)
    assert isolated == measure_functions(sources, max_functions=200)
    assert multiprocessing.active_children() == []
