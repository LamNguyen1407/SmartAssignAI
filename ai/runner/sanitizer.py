"""Đọc báo cáo AddressSanitizer, LeakSanitizer, UndefinedBehaviorSanitizer.

Tự kiểm tra đọc stderr của chương trình (`parse_sanitizer_findings`); đánh giá chỉ đọc file báo cáo
(`parse_report_findings`), vì chương trình in giả được vào stderr hoặc đóng nó.

Dạng báo cáo: https://github.com/google/sanitizers/wiki/AddressSanitizerLeakSanitizer
"""

import re
from collections.abc import Mapping

from cpp.parse import ANALYSIS_BUDGET_S, AnalysisTimeout, parse_cpp
from pipelines.isolation import ChildFailed, IsolatedCalls
from runner.rules import ANALYSIS_MEMORY_MB, CHILD_START_TIMEOUT_S

MAX_SUMMARY_CHARS = 300

# Neo đúng dạng dòng của sanitizer: chương trình in "runtime error: …" không phải bằng chứng.
_LEAK = re.compile(r"^==\d+==ERROR: (LeakSanitizer: detected memory leaks)", re.MULTILINE)
_LEAK_FATAL = b"LeakSanitizer has encountered a fatal error"
_LEAK_DETAILS = (
    re.compile(r"^Direct leak of .*", re.MULTILINE),
    re.compile(r"^Indirect leak of .*", re.MULTILINE),
)
_MEMORY_ERROR = re.compile(r"^==\d+==ERROR: AddressSanitizer: (.*)", re.MULTILINE)
# UBSan không tự xuống dòng nên báo cáo có thể nối sau chữ chương trình in dở. Chỉ khớp ký tự cuối
# của tên file: khớp cả tên mà không neo đầu dòng thì tốn thời gian bậc hai trên một dòng dài.
# Ký tự đó không phải chữ số: `12:3:4: runtime error:` do chương trình in ra không phải báo cáo.
_UNDEFINED = re.compile(r"[^\s:\d]:\d+:\d+: runtime error: (.*)")
# Bản dựng `trap`: lỗi UB thành signal mà ASan báo (arm64 `TRAP`, amd64 `ILL`).
_TRAP = re.compile(r"(?:TRAP|ILL)\b")
_SUMMARY = re.compile(r"^SUMMARY: AddressSanitizer: (.*)", re.MULTILINE)
# ASan ghi dòng này khi tiến trình kết thúc bình thường (`atexit=1`).
_EXIT_STATS = re.compile(rb"^AddressSanitizer exit stats:", re.MULTILINE)
# Bài nộp gọi API, đọc macro hay tắt sanitizer cho hàm của mình. `asm` cũng tính: nhãn
# `asm("__lsan_disable")` giấu tên trong chuỗi, mà chuỗi không nằm trong các token được so; `_Pragma`
# cũng vậy. Tạo tiến trình, thay ảnh chương trình và `syscall` cũng tính: lỗi khi đó nằm ngoài báo cáo
# của chương trình (con gọi `_exit`, ảnh cũ đã mất) hoặc bị một handler đặt thẳng qua nhân giấu đi.
# Cố ý bỏ qua `clone` (tên phương thức) và `system`, `popen`: hay gặp trong bài bình thường.
_INTERFERENCE = re.compile(
    r"__(?:asan|lsan|ubsan|sanitizer|interceptor)_.*"
    r"|_*no_sanitize.*"
    r"|_*no_address_safety_analysis_*"
    r"|__SANITIZE_.*"
    r"|_*(?:address|leak|undefined_behavior|thread|memory|hwaddress)_sanitizer_*"
    r"|__has_feature|__has_extension"
    r"|asm|__asm|__asm__|_Pragma"
    r"|fork|vfork|_Fork|execl|execlp|execle|execv|execve|execvp|execvpe|execveat|fexecve"
    r"|posix_spawn|posix_spawnp|syscall"
)


def parse_sanitizer_findings(stderr: bytes) -> list[tuple[str, str]]:
    """`(code, summary)`, nhiều nhất một mục mỗi `code`."""
    text = stderr.decode("utf-8", errors="replace")
    findings = _leak_findings(text)
    if match := _MEMORY_ERROR.search(text):
        findings.append(("memory_error", match[1]))
    if match := _UNDEFINED.search(text):
        findings.append(("undefined_behavior", match[1]))
    return _cut(findings)


def parse_report_findings(report: bytes) -> list[tuple[str, str]]:
    """Như trên, cho file báo cáo của bản dựng `trap`; không bao giờ dùng mẫu của UBSan."""
    text = report.decode("utf-8", errors="replace")
    findings = _leak_findings(text)
    errors = list(_MEMORY_ERROR.finditer(text))
    if match := next((m for m in errors if not _TRAP.match(m[1])), None):
        findings.append(("memory_error", match[1]))
    if match := next((m for m in errors if _TRAP.match(m[1])), None):
        summary = _SUMMARY.search(text, match.end())
        findings.append(("undefined_behavior", (summary or match)[1]))
    return _cut(findings)


def _leak_findings(text: str) -> list[tuple[str, str]]:
    leak = _LEAK.search(text)
    if leak is None:
        return []
    details = (pattern.search(text) for pattern in _LEAK_DETAILS)
    return [("memory_leak", next((m[0] for m in details if m), leak[1]))]


def _cut(findings: list[tuple[str, str]]) -> list[tuple[str, str]]:
    return [(code, summary.strip()[:MAX_SUMMARY_CHARS]) for code, summary in findings]


def finished_normally(report: bytes) -> bool:
    return _EXIT_STATS.search(report) is not None


def leak_check_failed(stderr: bytes) -> bool:
    return _LEAK_FATAL in stderr


def sanitizer_interference(submitted: Mapping[str, bytes]) -> bool:
    """Bài nộp có can thiệp vào sanitizer; file không đọc được trong hạn cũng tính là có."""
    with IsolatedCalls(_interferes, max_memory_mb=ANALYSIS_MEMORY_MB) as child:
        return any(_interferes_isolated(child, data) for data in submitted.values())


def _interferes_isolated(child: IsolatedCalls, data: bytes) -> bool:
    # Gọi rỗng để thời gian khởi động tiến trình không tính vào hạn của file (như S1).
    child.call(b"", timeout_s=CHILD_START_TIMEOUT_S)
    try:
        return child.call(data, timeout_s=ANALYSIS_BUDGET_S)
    except ChildFailed:
        return True


def _interferes(data: bytes) -> bool:
    """Chạy trong tiến trình con; tiến trình cha giữ hạn thật."""
    try:
        words = parse_cpp(data, budget_s=2 * ANALYSIS_BUDGET_S).words()
    except AnalysisTimeout:
        return True
    return any(_INTERFERENCE.fullmatch(word) for word in words)
