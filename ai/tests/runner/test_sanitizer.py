import time
from pathlib import Path

import pytest

from pipelines.isolation import ChildDied, ChildFailed, ChildMemoryError, ChildTimeout
from runner.sanitizer import (
    finished_normally,
    leak_check_failed,
    parse_report_findings,
    parse_sanitizer_findings,
    sanitizer_interference,
)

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
        (b"12:3:4: runtime error: x\n", []),  # chương trình tự in ra, không có tên file
        (b"a.cpp:3:4: runtime error: x\n", [("undefined_behavior", "x")]),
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


EXIT_STATS = b"AddressSanitizer exit stats:\nStats: 0M malloced (0M for red zones) by 3 calls\n"


def trap_report(signal: str) -> bytes:
    return (
        "AddressSanitizer:DEADLYSIGNAL\n"
        "=================================================================\n"
        f"==9==ERROR: AddressSanitizer: {signal} on unknown address 0x000000400b04 (pc 0x1 T0)\n"
        "    #0 0x400b04 in addMinutes(int, int) /work/b0s/charging.cpp:33\n"
        "SUMMARY: AddressSanitizer: "
        f"{signal} /work/b0s/charging.cpp:33 in addMinutes(int, int)\n"
        "==9==ABORTING\n"
    ).encode()


@pytest.mark.parametrize("signal", ["TRAP", "ILL"])
def test_trap_report_is_undefined_behavior(signal: str) -> None:
    assert parse_report_findings(trap_report(signal)) == [
        ("undefined_behavior", f"{signal} /work/b0s/charging.cpp:33 in addMinutes(int, int)")
    ]


@pytest.mark.parametrize(
    ("report", "findings"),
    [
        (LEAK, [("memory_leak", LEAK_SUMMARY)]),
        (OVERFLOW, [("memory_error", OVERFLOW_SUMMARY)]),
        # Hai tiến trình, hai file báo cáo nối nhau: mỗi loại lấy đúng dòng của mình.
        (
            OVERFLOW + trap_report("TRAP"),
            [
                ("memory_error", OVERFLOW_SUMMARY),
                ("undefined_behavior", "TRAP /work/b0s/charging.cpp:33 in addMinutes(int, int)"),
            ],
        ),
        (
            trap_report("TRAP") + OVERFLOW,
            [
                ("memory_error", OVERFLOW_SUMMARY),
                ("undefined_behavior", "TRAP /work/b0s/charging.cpp:33 in addMinutes(int, int)"),
            ],
        ),
        (UBSAN, []),
        (b"x.cpp:1:2: runtime error: forged\n", []),
        (EXIT_STATS, []),
        (b"", []),
    ],
)
def test_report_findings(report: bytes, findings: list[tuple[str, str]]) -> None:
    assert parse_report_findings(report) == findings


def test_trap_report_cut_before_its_summary_is_still_a_finding() -> None:
    report = trap_report("TRAP").split(b"SUMMARY")[0]
    [(code, summary)] = parse_report_findings(report)
    assert code == "undefined_behavior" and summary.startswith("TRAP on unknown address")


@pytest.mark.parametrize(
    ("report", "finished"),
    [
        (EXIT_STATS, True),
        (LEAK + EXIT_STATS, True),
        (b"", False),
        (LEAK, False),
        (b"see AddressSanitizer exit stats:\n", False),
    ],
)
def test_finished_normally(report: bytes, finished: bool) -> None:
    assert finished_normally(report) is finished


@pytest.mark.parametrize(
    "source",
    [
        b"void f() { __lsan_disable(); }",
        b'extern "C" const char* __asan_default_options() { return ""; }',
        b"#define QUIET __lsan_ignore_object",
        b'__attribute__((no_sanitize("address"))) void f() {}',
        b"__attribute__((no_sanitize_address)) void f() {}",
        b"__attribute__((__no_sanitize_undefined__)) void f() {}",
        b"#ifdef __SANITIZE_ADDRESS__\n#endif",
        b"#if __has_feature(address_sanitizer)\n#endif",
        b"#if __has_extension(x)\n#endif",
        b"#define NAME __leak_sanitizer__",
        # Tên cũ của `no_sanitize_address` trong GCC.
        b"__attribute__((no_address_safety_analysis)) void f() {}",
        b"__attribute__((__no_address_safety_analysis__)) void f() {}",
        # Nhãn asm giấu tên trong chuỗi.
        b'void quiet() __asm__("__lsan_disable");',
        b'const char* f() asm("__asan_default_options");',
        b'void f() { __asm("nop"); }',
        b'_Pragma("redefine_extname quiet __lsan_disable") void quiet();',
        # Lỗi nằm ở tiến trình hay ảnh chương trình khác, hoặc handler đặt thẳng qua nhân.
        b"void f() { fork(); }",
        b"void f() { vfork(); }",
        b"void f() { _Fork(); }",
        b"void f() { execl(); }",
        b"void f() { execlp(); }",
        b"void f() { execle(); }",
        b"void f() { execv(); }",
        b"void f() { execve(); }",
        b"void f() { execvp(); }",
        b"void f() { execvpe(); }",
        b"void f() { execveat(); }",
        b"void f() { fexecve(); }",
        b"void f() { posix_spawn(); }",
        b"void f() { posix_spawnp(); }",
        b"void f() { syscall(); }",
    ],
)
def test_interference(source: bytes) -> None:
    files = {"a.h": b"int x;\n", "a.cpp": source + b"\n"}
    assert sanitizer_interference(files) is True


def test_ordinary_code_is_not_interference() -> None:
    source = (
        b"// __lsan_disable() no_sanitize __has_feature asm\n"
        b'const char* t = "__asan_default_options __SANITIZE_ADDRESS__";\n'
        b"#if __has_include(<map>)\n#endif\n"
        b"int input_sanitizer = 0; int sanitizer_count, my__asan_x, asm_count;\n"
        b"struct Shape { Shape* clone() const; }; int forks[5], exec, syscalls;\n"
        b'int main() { system("pause"); popen("ls", "r"); exit(input_sanitizer); }\n'
    )
    assert sanitizer_interference({"a.cpp": source, "b.cpp": b""}) is False
    assert sanitizer_interference({}) is False


@pytest.mark.parametrize("failure", [ChildTimeout, ChildMemoryError, ChildDied])
def test_file_that_cannot_be_read_is_interference(
    monkeypatch: pytest.MonkeyPatch, failure: type[ChildFailed]
) -> None:
    def call(self: object, data: bytes, *, timeout_s: float) -> bool:
        if data:
            assert timeout_s == 1.0
            raise failure
        return False

    monkeypatch.setattr("pipelines.isolation.IsolatedCalls.call", call)
    assert sanitizer_interference({"a.cpp": b"int x;"}) is True


def test_hostile_file_is_interference() -> None:
    assert sanitizer_interference({"a.cpp": b"[[a" * 87_381}) is True
