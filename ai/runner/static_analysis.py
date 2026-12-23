"""S4, phần cppcheck: chạy trong sandbox và đọc báo cáo XML (spec mục 11.2, D29)."""

import re
import shlex
import xml.etree.ElementTree as ET
from collections.abc import Collection, Sequence
from pathlib import PurePosixPath
from typing import Literal

from runner.models import CppcheckFinding, CppcheckResult
from runner.pipeline import CheckInput
from runner.sandbox import WORK_ROOT, Sandbox, SandboxLimits, SandboxRun
from runner.settings import SandboxSettings, StaticSettings

# cppcheck không đọc được chính bài nộp, nên không có phát hiện nào khác đáng tin.
TOOL_ERROR_IDS = frozenset(
    {"syntaxError", "internalAstError", "internalError", "cppcheckError", "unknownMacro"}
)
_SRC = f"{WORK_ROOT}/src"
_STARTER = f"{WORK_ROOT}/starter"
_STD = re.compile(r"-std=(?:c|gnu)\+\+(98|03|11|14|17|20|23)")
_SPLICE = re.compile(rb"\\\s*?\n")
_MAX_MESSAGE_CHARS = 300


def cppcheck_std(compile_command: str) -> str | None:
    for token in shlex.split(compile_command):
        if match := _STD.fullmatch(token):
            return f"c++{match[1]}"
    return None


def cppcheck_argv(submit_files: Sequence[str], std: str | None) -> tuple[str, ...]:
    """Không có `--inline-suppr`: chú thích `cppcheck-suppress` trong bài không có tác dụng."""
    return (
        "cppcheck",
        "--xml",
        "--enable=warning,style,performance,portability",
        "--language=c++",
        *((f"--std={std}",) if std else ()),
        "-q",
        "-I",
        _STARTER,
        *(f"{_SRC}/{name}" for name in submit_files),
    )


def run_cppcheck(
    sandbox: Sandbox, inp: CheckInput, static: StaticSettings, base: SandboxSettings
) -> CppcheckResult:
    sources = {
        name: inp.submitted[name] for name in inp.request.submit_files if name in inp.submitted
    }
    if not sources or any(_poses_as_starter(data) for data in sources.values()):
        return _tool_error("unreadable")
    files = {f"src/{name}": data for name, data in sources.items()}
    files |= {f"starter/{path}": data for path, data in inp.starter.items()}
    limits = SandboxLimits(
        wall_s=static.cppcheck_timeout_s,
        memory_mb=static.cppcheck_memory_mb,
        cpus=base.cpus,
        pids=base.pids,
        output_bytes=base.output_limit_bytes,
        file_size_bytes=base.output_limit_bytes + 1,
        tmpfs_mb=base.run_tmpfs_mb,
    )
    argv = cppcheck_argv(list(sources), cppcheck_std(inp.request.compile_command))
    with sandbox.workspace(files) as workspace:
        result = workspace.run(SandboxRun(argv=argv, cwd="src", limits=limits))
    if (
        result.timed_out
        or result.oom_killed
        or result.output_truncated
        or result.exit_code != 0  # có phát hiện thì cppcheck vẫn thoát 0
    ):
        return _tool_error("tool_failed")
    return parse_cppcheck_xml(
        result.stderr.decode("utf-8", "replace"),
        allowed_files=list(sources),
        max_findings=static.max_findings,
    )


def parse_cppcheck_xml(
    xml_text: str, *, allowed_files: Collection[str], max_findings: int
) -> CppcheckResult:
    # Báo cáo thật không có DTD; bỏ hẳn để không phải mở rộng entity nào.
    if "<!DOCTYPE" in xml_text or "<!ENTITY" in xml_text:
        return _tool_error("tool_failed")
    try:
        root = ET.fromstring(xml_text)
        if root.tag != "results":
            return _tool_error("tool_failed")
        errors = list(root.iter("error"))
        if any(error.attrib["id"] in TOOL_ERROR_IDS for error in errors):
            return _tool_error("unreadable")
        findings = [
            finding for error in errors if (finding := _finding(error, allowed_files)) is not None
        ]
    except (ET.ParseError, KeyError, ValueError):
        return _tool_error("tool_failed")
    findings.sort(key=lambda item: (item.severity != "error", item.file, item.line))
    return CppcheckResult(
        status="ok",
        reason=None,
        error_count=sum(item.severity == "error" for item in findings),
        warning_count=sum(item.severity == "warning" for item in findings),
        findings=findings[:max_findings],
    )


def _finding(error: ET.Element, allowed_files: Collection[str]) -> CppcheckFinding | None:
    location = error.find("location")
    if location is None:
        return None
    path = location.attrib["file"]
    if path.startswith(f"{_STARTER}/"):
        return None
    name = PurePosixPath(path).name
    if name not in allowed_files:
        # `#line 1 "x.h"` trong bài đổi `location`; `file0` là file mà cppcheck đang phân tích.
        name = PurePosixPath(error.attrib["file0"]).name
        if name not in allowed_files:
            return None
    return CppcheckFinding(
        id=error.attrib["id"],
        severity=error.attrib["severity"],
        file=name,
        line=int(location.attrib["line"]),
        message=error.attrib["msg"][:_MAX_MESSAGE_CHARS],
    )


def _poses_as_starter(source: bytes) -> bool:
    """`#line 1 "/work/starter/…"` sẽ làm mọi phát hiện trong bài bị coi là của file khung."""
    return f'"{_STARTER}/'.encode() in _SPLICE.sub(b"", source)


def _tool_error(reason: Literal["tool_failed", "unreadable"]) -> CppcheckResult:
    return CppcheckResult(
        status="tool_error", reason=reason, error_count=0, warning_count=0, findings=[]
    )
