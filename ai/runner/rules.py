"""S1 kiểm tra quy định (C8) trên cây cú pháp; không chạy code của sinh viên."""

import math
import time
from collections.abc import Callable, Collection, Mapping, Sequence

from cpp.parse import ANALYSIS_BUDGET_S, AnalysisTimeout, CppSource, Symbol, parse_cpp
from runner.models import CheckRules, RulesResult, RuleViolation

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

# Bài thiếu một phần hoặc chưa kiểm được: không biên dịch.
_BLOCKING_CODES = ("missing_file", "file_too_large", "analysis_timeout")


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
    for name in submit_files:
        if name in oversized or len(submitted.get(name, b"")) > max_file_bytes:
            violations.append(
                RuleViolation(code="file_too_large", file=name, line=None, detail=name)
            )
        elif name not in submitted:
            violations.append(RuleViolation(code="missing_file", file=name, line=None, detail=name))
        else:
            budget_s = min(ANALYSIS_BUDGET_S, deadline - clock())
            try:
                violations += _check_source(
                    name, parse_cpp(submitted[name], budget_s=budget_s), rules
                )
            except AnalysisTimeout:
                violations.append(
                    RuleViolation(code="analysis_timeout", file=name, line=None, detail=name)
                )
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


def _check_source(name: str, source: CppSource, rules: CheckRules) -> list[RuleViolation]:
    # Khoá (dòng, mã, mục): một vi phạm cho mỗi mục quy định trên mỗi dòng.
    found: set[tuple[int, str, str]] = set()
    if rules.allowed_includes:
        found |= {
            (include.line, "banned_include", include.path)
            for include in source.includes()
            if include.path not in rules.allowed_includes
        }
    for pattern in rules.banned_patterns:
        found |= {(symbol.line, "banned_pattern", pattern) for symbol in _matches(source, pattern)}
    return [
        RuleViolation(code=code, file=name, line=line, detail=detail[:MAX_DETAIL_CHARS])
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
