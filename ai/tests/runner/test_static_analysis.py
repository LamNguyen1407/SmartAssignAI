import pytest
from pipeline_fixtures import make_input

from evaluation.sample_assignment import SAMPLE_COMPILE
from runner.models import CppcheckResult
from runner.sandbox import FakeSandbox, fake_result
from runner.settings import SandboxSettings, StaticSettings
from runner.static_analysis import (
    cppcheck_argv,
    cppcheck_std,
    parse_cppcheck_xml,
    run_cppcheck,
    with_gcc_macros,
)

FILE = "/work/src/charging.cpp"
CLEAN = '<?xml version="1.0" encoding="UTF-8"?>\n<results version="2"><errors></errors></results>'


def error(
    error_id: str = "arrayIndexOutOfBounds",
    severity: str = "error",
    file: str | None = FILE,
    line: int = 12,
    message: str = "sai",
) -> str:
    location = "" if file is None else f'<location file="{file}" line="{line}" column="1"/>'
    head = f'<error id="{error_id}" severity="{severity}" msg="{message}" file0="{FILE}">'
    return f"{head}{location}</error>"


def report(*errors: str) -> str:
    return CLEAN.replace("<errors></errors>", f"<errors>{''.join(errors)}</errors>")


def parse(xml: str, max_findings: int = 50) -> CppcheckResult:
    return parse_cppcheck_xml(xml, allowed_files=["charging.cpp"], max_findings=max_findings)


def assert_tool_error(result: CppcheckResult, reason: str) -> None:
    assert (result.status, result.reason) == ("tool_error", reason)
    assert (result.error_count, result.warning_count, result.findings) == (0, 0, [])


def run(sandbox: FakeSandbox, **overrides) -> CppcheckResult:
    return run_cppcheck(sandbox, make_input(**overrides), StaticSettings(), SandboxSettings())


@pytest.mark.parametrize(
    ("command", "std"),
    [
        (SAMPLE_COMPILE, "c++17"),
        ("g++ -std=gnu++20 -o a a.cpp", "c++20"),
        ("g++ -std=c++2a -o a a.cpp", None),
        ("g++ -o a a.cpp", None),
    ],
)
def test_std_from_compile_command(command: str, std: str | None) -> None:
    assert cppcheck_std(command) == std


def test_argv_never_enables_inline_suppression() -> None:
    argv = cppcheck_argv(["charging.cpp"], "c++17")
    assert argv == (
        "cppcheck",
        "--xml",
        "--enable=warning,style,performance,portability",
        "--language=c++",
        "--std=c++17",
        "--include=/tmp/gcc-macros.h",
        "--force",
        "-q",
        "-I",
        "/work/starter",
        "/work/src/charging.cpp",
    )
    assert not any("inline-suppr" in item for item in argv)
    assert not any(item.startswith("--std") for item in cppcheck_argv(["charging.cpp"], None))


def test_include_dirs_of_the_compile_command_reach_cppcheck() -> None:
    command = "g++ -std=c++17 -Iinc -DMODE=2 -Ilib/include -o a a.cpp"
    request = make_input().request.model_copy(update={"compile_command": command})
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    run(sandbox, request=request)
    argv = sandbox.runs[0].argv
    assert argv[argv.index("-I") :] == (
        *("-I", "/work/starter"),
        *("-I", "/work/starter/inc"),
        *("-I", "/work/starter/lib/include"),
        "/work/src/charging.cpp",
    )


def test_gcc_macros_come_from_the_compile_options() -> None:
    """Macro theo đúng lệnh của giảng viên; tên file và thư viện không liên quan."""
    command = "g++ -std=c++17 -Wall -O2 -DMODE=2 -pthread -fno-rtti -Iinc -o a a.cpp -lm"
    argv = with_gcc_macros(command, ("cppcheck", "a b.cpp"))
    assert argv[:2] == ("sh", "-c") and argv[-2:] == ("cppcheck", "a b.cpp")
    assert argv[2] == (
        "g++ -std=c++17 -O2 -DMODE=2 -pthread -fno-rtti -E -dM -x c++ /dev/null"
        ' >/tmp/gcc-macros.h && exec "$@"'
    )


def test_parse_filters_to_submitted_files() -> None:
    result = parse(
        report(
            error(),
            error(severity="warning", file="/work/starter/main.cpp", line=3),
            error(file="/work/starter/charging.cpp"),  # file khung trùng tên file nộp
            error("checkersReport", "information", file=None),
        )
    )
    assert (result.status, result.reason) == ("ok", None)
    assert (result.error_count, result.warning_count) == (1, 0)
    [finding] = result.findings
    assert finding.model_dump() == {
        "id": "arrayIndexOutOfBounds",
        "severity": "error",
        "file": "charging.cpp",
        "line": 12,
        "message": "sai",
    }


@pytest.mark.parametrize("name", ["x.h", "", "/work/./starter/main.cpp", "../starter/main.cpp"])
def test_renamed_location_is_still_the_submitted_file(name: str) -> None:
    """`#line 1 "x.h"` trong bài đổi tên file mà cppcheck báo; file đang phân tích thì không đổi."""
    result = parse(report(error(file=name, line=3)))
    assert result.error_count == 1
    assert (result.findings[0].file, result.findings[0].line) == ("charging.cpp", 3)


def test_parse_caps_findings_but_counts_all() -> None:
    errors = [error(line=line) for line in range(60, 0, -1)]
    result = parse(report(error(severity="warning", line=1), *errors))
    assert (result.error_count, result.warning_count) == (60, 1)
    assert [finding.line for finding in result.findings] == list(range(1, 51))
    assert {finding.severity for finding in result.findings} == {"error"}


def test_warnings_come_before_style_notes_and_tool_notices_are_dropped() -> None:
    notes = [error("useStlAlgorithm", "style", line=line) for line in range(1, 61)]
    notice = error("normalCheckLevelMaxBranches", "information", line=1)
    result = parse(report(notice, *notes, error("uninitMemberVar", "warning", line=99), error()))
    severities = [finding.severity for finding in result.findings]
    assert severities == ["error", "warning", *["style"] * 48]


def test_parse_cuts_long_messages() -> None:
    assert parse(report(error(message="x" * 400))).findings[0].message == "x" * 300


@pytest.mark.parametrize(
    ("xml", "reason"),
    [
        (report().replace("<results", "<!DOCTYPE results><results"), "tool_failed"),
        (
            report(error(message="&a;")).replace(
                "<results", '<!DOCTYPE results [<!ENTITY a "b">]><results'
            ),
            "tool_failed",
        ),
        (report().replace("<errors>", '<!ENTITY a "b"><errors>'), "tool_failed"),
        ("not xml", "tool_failed"),
        ("", "tool_failed"),
        ("<other/>", "tool_failed"),
        (report('<error id="x"><location file="y" line="z"/></error>'), "tool_failed"),
        (report(error("syntaxError")), "unreadable"),
        (report(error(), error("unknownMacro")), "unreadable"),
        (report(error("internalError", file=None)), "unreadable"),
        (report(error("toomanyconfigs", "information", file=None)), "unreadable"),
    ],
)
def test_parse_rejects_entities_garbage_and_tool_errors(xml: str, reason: str) -> None:
    assert_tool_error(parse(xml), reason)


def test_run_lays_out_files() -> None:
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=report(error()).encode()))
    result = run(sandbox)
    assert result.status == "ok" and result.error_count == 1
    [staged] = sandbox.staged
    assert staged["src/charging.cpp"] == b'#include "charging.h"\n'
    assert staged["starter/charging.h"] == b"HEADER" and "starter/main.cpp" in staged
    [only] = sandbox.runs
    command = make_input().request.compile_command
    assert only.argv == with_gcc_macros(command, cppcheck_argv(["charging.cpp"], "c++17"))
    assert only.cwd == "src" and only.writable is False
    assert (only.limits.wall_s, only.limits.memory_mb) == (60, 512)
    assert (only.limits.pids, only.limits.tmpfs_mb) == (64, 64)
    assert only.limits.file_size_bytes == only.limits.output_bytes + 1


def test_run_uses_only_files_that_were_loaded() -> None:
    inp = make_input()
    request = inp.request.model_copy(update={"submit_files": ["charging.cpp", "extra.cpp"]})
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    assert run(sandbox, request=request).status == "ok"
    assert sandbox.runs[0].argv[-1] == "/work/src/charging.cpp"
    assert "src/extra.cpp" not in sandbox.staged[0]

    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    assert_tool_error(run(sandbox, request=request, submitted={}), "unreadable")
    assert sandbox.runs == [] and sandbox.staged == []


@pytest.mark.parametrize(
    "result",
    [
        fake_result(stderr=CLEAN.encode(), timed_out=True),
        fake_result(stderr=CLEAN.encode(), oom_killed=True),
        fake_result(stderr=CLEAN.encode(), output_truncated=True),
        fake_result(1, stderr=CLEAN.encode()),
        fake_result(None, stderr=CLEAN.encode()),
    ],
)
def test_run_limits_are_tool_errors(result) -> None:
    assert_tool_error(run(FakeSandbox(lambda run, files: result)), "tool_failed")


def test_run_reports_source_that_cppcheck_cannot_read() -> None:
    xml = report(error("syntaxError")).encode()
    result = run(FakeSandbox(lambda run, files: fake_result(stderr=xml)))
    assert_tool_error(result, "unreadable")


@pytest.mark.parametrize("path", [b"/work/starter/a.h", b"/work/sta\\\nrter/a.h"])
def test_source_that_poses_as_a_starter_file_is_unreadable(path: bytes) -> None:
    """Lỗi ở file khung không tính cho bài nộp, nên bài không được tự nhận là file khung."""
    submitted = {"charging.cpp": b'#line 1 "' + path + b'"\nint f();\n'}
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    assert_tool_error(run(sandbox, submitted=submitted), "unreadable")


@pytest.mark.parametrize(
    "source",
    [
        b"#if __has_include(<vector>)\nint f();\n#endif\n",
        b"#if defined(X) || __has_\\\nbuiltin(__builtin_expect)\nint f();\n#endif\n",
        b"#define HAS __has_cpp_attribute\n#if HAS(nodiscard)\nint f();\n#endif\n",
    ],
)
def test_condition_that_cppcheck_cannot_evaluate_is_unreadable(source: bytes) -> None:
    """cppcheck coi `__has_…` là sai và bỏ cả nhánh mà không báo gì."""
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    assert_tool_error(run(sandbox, submitted={"charging.cpp": source}), "unreadable")


def test_mention_of_has_include_in_text_is_fine() -> None:
    source = b'// __has_include\nconst char* note = "__has_include";\n'
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    assert run(sandbox, submitted={"charging.cpp": source}).status == "ok"


@pytest.mark.parametrize(
    "source",
    [
        b'#include "/dev/zero"\n',
        b"#include </etc/hostname>\n",
        b'  #  include  "/dev/zero"\n',
        b'#inc\\\nlude \\\n"/dev/zero"\n',
        b'#/* x */include/* y */"/dev/zero"\n',
        b'int f();\n#if 0\n#include "/dev/zero"\n#endif\n',
        b'#include "../../dev/zero"\n',
        b"#include <../../dev/zero>\n",
        b'#define P "/dev/zero"\n#include P\n',
    ],
)
def test_absolute_include_is_unreadable(source: bytes) -> None:
    """`#include "/dev/zero"` làm cppcheck đọc tới hết hạn giờ."""
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    assert_tool_error(run(sandbox, submitted={"charging.cpp": source}), "unreadable")
    assert sandbox.staged == []


@pytest.mark.parametrize(
    "source",
    [
        b'#include "charging.h"\n#include <vector>\n',
        b'#include "../starter/charging.h"\n#include "lib/fee.h"\n',
        b'const char* path = "/tmp/a";\n',
        b'// #include "/dev/zero"\nint f();\n',
        b'const char* note = "#include \\"/dev/zero\\"";\n',
    ],
)
def test_other_includes_and_strings_are_read(source: bytes) -> None:
    sandbox = FakeSandbox(lambda run, files: fake_result(stderr=CLEAN.encode()))
    assert run(sandbox, submitted={"charging.cpp": source}).status == "ok"
