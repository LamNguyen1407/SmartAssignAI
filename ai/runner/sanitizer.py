"""Đọc báo cáo AddressSanitizer, LeakSanitizer, UndefinedBehaviorSanitizer trong stderr.

Dạng báo cáo: https://github.com/google/sanitizers/wiki/AddressSanitizerLeakSanitizer
"""

import re

MAX_SUMMARY_CHARS = 300

_LEAK = "ERROR: LeakSanitizer: detected memory leaks"
_LEAK_FATAL = b"LeakSanitizer has encountered a fatal error"
_LEAK_DETAILS = (
    re.compile(r"^Direct leak of .*", re.MULTILINE),
    re.compile(r"^Indirect leak of .*", re.MULTILINE),
)
_MEMORY_ERROR = re.compile(r"ERROR: AddressSanitizer: (.*)")
_UNDEFINED = re.compile(r"runtime error: (.*)")


def parse_sanitizer_findings(stderr: bytes) -> list[tuple[str, str]]:
    """`(code, summary)`, nhiều nhất một mục mỗi `code`."""
    text = stderr.decode("utf-8", errors="replace")
    findings: list[tuple[str, str]] = []
    if _LEAK in text:
        details = (pattern.search(text) for pattern in _LEAK_DETAILS)
        findings.append(("memory_leak", next((m[0] for m in details if m), _LEAK)))
    if match := _MEMORY_ERROR.search(text):
        findings.append(("memory_error", match[1]))
    if match := _UNDEFINED.search(text):
        findings.append(("undefined_behavior", match[1]))
    return [(code, summary.strip()[:MAX_SUMMARY_CHARS]) for code, summary in findings]


def leak_check_failed(stderr: bytes) -> bool:
    return _LEAK_FATAL in stderr
