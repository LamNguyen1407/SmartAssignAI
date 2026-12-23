"""S1 kiểm tra quy định (C8) trên cây cú pháp; không chạy code của sinh viên."""

import math
import time
from collections.abc import Callable, Collection, Mapping, Sequence

from cpp.parse import ANALYSIS_BUDGET_S, AnalysisTimeout, CppSource, Symbol, parse_cpp
from pipelines.isolation import ChildDied, ChildMemoryError, ChildTimeout, IsolatedCalls
from runner.models import CheckRules, RulesResult, RuleViolation, ViolationCode

OUTPUT_IDENTIFIERS = frozenset(
    {
        "cout",
        "cerr",
        "clog",
        "wcout",
        "wcerr",
        "printf",
        "puts",
        "putchar",
        "fprintf",
        "fputs",
        "perror",
        "vprintf",
    }
)
MAX_VIOLATIONS = 100
MAX_DETAIL_CHARS = 200
# Trần không gian địa chỉ của tiến trình phân tích. File C++ thật 256 KiB cần khoảng 55 MB; file cố
# ý phá (`x<` lặp lại) cần tới 870 MB. Cả container `runner` chỉ được 768 MiB.
ANALYSIS_MEMORY_MB = 256

# Bài thiếu một phần hoặc chưa kiểm được: không biên dịch.
_BLOCKING_CODES = ("missing_file", "file_too_large", "analysis_timeout")
_CHILD_START_TIMEOUT_S = 30

# (dòng, mã, mục vi phạm)
_Finding = tuple[int, ViolationCode, str]


def check_rules(
    submitted: Mapping[str, bytes],
    submit_files: Sequence[str],
    rules: CheckRules,
    *,
    max_file_bytes: int,
    oversized: Collection[str] = (),
    deadline: float = math.inf,
    clock: Callable[[], float] = time.monotonic,
) -> RulesResult:
    """`oversized`: tên file bên gọi đã từ chối đọc vì quá cỡ, không có trong `submitted`.

    `deadline`: hạn của cả lượt theo `clock`; mỗi file còn có hạn phân tích riêng.
    """
    violations: list[RuleViolation] = []

    def report(code: ViolationCode, name: str, line: int | None, detail: str) -> None:
        violations.append(RuleViolation(code=code, file=name, line=line, detail=detail))

    with IsolatedCalls(_analyse, max_memory_mb=ANALYSIS_MEMORY_MB) as child:
        for name in submit_files:
            if name in oversized or len(submitted.get(name, b"")) > max_file_bytes:
                report("file_too_large", name, None, name)
            elif name not in submitted:
                report("missing_file", name, None, name)
            elif (
                findings := _analyse_isolated(child, submitted[name], rules, deadline, clock)
            ) is None:
                report("analysis_timeout", name, None, name)
            else:
                for line, code, detail in findings:
                    report(code, name, line, detail)
    return RulesResult(ok=not violations, violations=_cap(violations))


def blocks_build(result: RulesResult) -> bool:
    return any(item.code in _BLOCKING_CODES for item in result.violations)


def _cap(violations: list[RuleViolation]) -> list[RuleViolation]:
    """Giữ mọi mục làm bài bị chặn, rồi các mục đầu tiên; thứ tự file, dòng không đổi."""
    room = MAX_VIOLATIONS - sum(item.code in _BLOCKING_CODES for item in violations)
    kept: list[RuleViolation] = []
    for item in violations:
        if item.code in _BLOCKING_CODES:
            kept.append(item)
        elif room > 0:
            kept.append(item)
            room -= 1
    return kept


def _analyse_isolated(
    child: IsolatedCalls,
    data: bytes,
    rules: CheckRules,
    deadline: float,
    clock: Callable[[], float],
) -> list[_Finding] | None:
    """`None`: không phân tích xong trong hạn hoặc trong trần RAM.

    File là của sinh viên: tree-sitter chỉ đọc nó trong tiến trình con, nên file phá được tiến
    trình đó chứ không phá được `runner`.
    """
    if clock() >= deadline:
        return None
    # Gọi rỗng để thời gian khởi động tiến trình (mới hoặc vừa thay) không tính vào hạn của file.
    child.call(b"", [], [], timeout_s=_CHILD_START_TIMEOUT_S)
    budget_s = min(ANALYSIS_BUDGET_S, deadline - clock())
    try:
        return child.call(data, rules.allowed_includes, rules.banned_patterns, timeout_s=budget_s)
    except (ChildTimeout, ChildMemoryError, ChildDied):
        return None


def _analyse(
    data: bytes, allowed_includes: Sequence[str], banned_patterns: Sequence[str]
) -> list[_Finding] | None:
    """Chạy trong tiến trình con. Một vi phạm cho mỗi mục quy định trên mỗi dòng."""
    # Tiến trình cha giữ hạn thật; hạn rộng hơn ở đây chỉ để tự dừng khi cha đã chết.
    try:
        source = parse_cpp(data, budget_s=2 * ANALYSIS_BUDGET_S)
    except AnalysisTimeout:
        return None
    found: set[_Finding] = set()
    if allowed_includes:
        found |= {
            (include.line, "banned_include", include.path)
            for include in source.includes()
            if include.path not in allowed_includes
        }
    for pattern in banned_patterns:
        found |= {(symbol.line, "banned_pattern", pattern) for symbol in _matches(source, pattern)}
    return [
        (line, code, detail[:MAX_DETAIL_CHARS])
        for line, code, detail in sorted(found)[:MAX_VIOLATIONS]
    ]


def _matches(source: CppSource, pattern: str) -> list[Symbol]:
    if pattern == "rule:no_main":
        return [
            symbol
            for symbol in source.function_definitions()
            if symbol.name == "main" and not symbol.in_class
        ]
    if pattern == "rule:no_output":
        return source.identifiers(OUTPUT_IDENTIFIERS)
    return source.identifiers({pattern})
