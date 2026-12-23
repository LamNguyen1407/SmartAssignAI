"""S1 kiểm tra quy định (C8) trên cây cú pháp; không chạy code của sinh viên."""

from collections.abc import Collection, Mapping, Sequence

from cpp.parse import CppSource, Symbol, parse_cpp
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


def check_rules(
    submitted: Mapping[str, bytes],
    submit_files: Sequence[str],
    rules: CheckRules,
    *,
    max_file_bytes: int,
    oversized: Collection[str] = (),
) -> RulesResult:
    """`oversized`: tên file bên gọi đã từ chối đọc vì quá cỡ, không có trong `submitted`."""
    violations: list[RuleViolation] = []
    for name in submit_files:
        if name in oversized or len(submitted.get(name, b"")) > max_file_bytes:
            violations.append(
                RuleViolation(code="file_too_large", file=name, line=None, detail=name)
            )
        elif name not in submitted:
            violations.append(RuleViolation(code="missing_file", file=name, line=None, detail=name))
        else:
            violations += _check_source(name, parse_cpp(submitted[name]), rules)
    return RulesResult(ok=not violations, violations=violations)


def blocks_build(result: RulesResult) -> bool:
    return any(item.code in ("missing_file", "file_too_large") for item in result.violations)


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
        RuleViolation(code=code, file=name, line=line, detail=detail)
        for line, code, detail in sorted(found)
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
