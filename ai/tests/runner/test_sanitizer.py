import time
from pathlib import Path

import pytest

from runner.sanitizer import leak_check_failed, parse_sanitizer_findings

DATA = Path(__file__).parent / "data"
LEAK = (DATA / "asan-leak.txt").read_bytes()
OVERFLOW = (DATA / "asan-overflow.txt").read_bytes()
UBSAN = (DATA / "ubsan.txt").read_bytes()
LEAK_SUMMARY = "Direct leak of 4000 byte(s) in 1 object(s) allocated from:"
OVERFLOW_SUMMARY = (
    "heap-buffer-overflow on address 0x502000000034 at pc 0x000000401a40 "
    "bp 0xffffd4c0 sp 0xffffd4d0"
)


@pytest.mark.parametrize(
    ("stderr", "findings"),
    [
        (LEAK, [("memory_leak", LEAK_SUMMARY)]),
        (LEAK + LEAK, [("memory_leak", LEAK_SUMMARY)]),
        (
            OVERFLOW,
            [
                (
                    "memory_error",
                    OVERFLOW_SUMMARY,
                )
            ],
        ),
        (
            UBSAN,
            [
                (
                    "undefined_behavior",
                    "signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'",
                )
            ],
        ),
        (b"", []),
        (b"runtime error: bad input\n", []),
        (b"main: runtime error: bad input\n", []),
        # UBSan không tự xuống dòng khi chương trình in dở một dòng ra stderr.
        (
            b"Dang tinh tong: u.cpp:2:94: runtime error: signed integer overflow\n",
            [("undefined_behavior", "signed integer overflow")],
        ),
        (b"ERROR: AddressSanitizer: mine\n", []),
        (b"see ERROR: LeakSanitizer: detected memory leaks\n", []),
        (b"Khong mo duoc tep\n\xff\xfe\n", []),
    ],
)
def test_parse_findings(stderr: bytes, findings: list[tuple[str, str]]) -> None:
    assert parse_sanitizer_findings(stderr) == findings


def test_long_line_without_a_report_is_read_in_linear_time() -> None:
    started = time.perf_counter()
    assert parse_sanitizer_findings(b"x" * 1_000_000) == []
    assert time.perf_counter() - started < 2


def test_different_codes_are_all_reported() -> None:
    codes = [code for code, _ in parse_sanitizer_findings(UBSAN + LEAK)]
    assert sorted(codes) == ["memory_leak", "undefined_behavior"]


def test_leak_without_direct_line_uses_indirect_line() -> None:
    stderr = LEAK.replace(b"Direct leak of 4000", b"Other text 4000")
    assert parse_sanitizer_findings(stderr) == [
        ("memory_leak", "Indirect leak of 32 byte(s) in 1 object(s) allocated from:")
    ]


def test_summary_is_cut() -> None:
    [(_, summary)] = parse_sanitizer_findings(b"a.cpp:1:1: runtime error: " + b"x" * 1000)
    assert summary == "x" * 300


def test_leak_check_failed() -> None:
    fatal = b"==1==LeakSanitizer has encountered a fatal error.\n"
    assert leak_check_failed(fatal) is True
    assert parse_sanitizer_findings(fatal) == []
    assert leak_check_failed(LEAK) is False
