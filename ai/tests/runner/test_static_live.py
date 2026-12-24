"""S4 và nhóm ẩn trên Docker thật, với đề mẫu và các biến thể lỗi."""

import uuid
from dataclasses import replace
from pathlib import Path

import pytest
from pipeline_fixtures import case, ignore_progress, io_group, make_input

from evaluation.fixture_zips import FIXTURES_DIR, HIDDEN_IO_DIR, zip_dir
from evaluation.sample_assignment import REFERENCE_SOLUTION, sample_check_input
from runner.archive import ZipLimits, load_test_group, safe_unzip
from runner.docker_sandbox import DockerSandbox
from runner.models import CppcheckResult
from runner.pipeline import GroupInput, run_self_check
from runner.settings import check_config, load_runner_settings
from runner.static_analysis import run_cppcheck
from runner.static_stage import run_assessment_checks

pytestmark = pytest.mark.sandbox

LIVE = Path(__file__).parent / "live"
STATIC_FAULTS = FIXTURES_DIR / "sample-solutions" / "static-faults"
SETTINGS = load_runner_settings({"MONGODB_URI": "mongodb://unused", "MONGODB_DB": "unused"})
HIDDEN_ID = "65f0c0ffee000000000e0002"
OUT_OF_BOUNDS = b"int f() {\n    int a[2] = {0, 0};\n    a[5] = 1;\n    return a[0];\n}\n"


def solution(name: str) -> bytes:
    if name == "reference":
        return REFERENCE_SOLUTION.read_bytes()
    return (STATIC_FAULTS / name / "charging.cpp").read_bytes()


def cppcheck(sandbox: DockerSandbox, source: bytes) -> CppcheckResult:
    return run_cppcheck(sandbox, sample_check_input(source), SETTINGS.static, SETTINGS.sandbox)


async def no_beat() -> None:
    pass


@pytest.mark.parametrize("name", ["reference", "high-ccn"])
def test_reference_has_no_cppcheck_errors(live_static_sandbox: DockerSandbox, name: str) -> None:
    result = cppcheck(live_static_sandbox, solution(name))
    assert result.status == "ok" and result.error_count == 0, result


def test_cppcheck_error_fixture_detected(live_static_sandbox: DockerSandbox) -> None:
    result = cppcheck(live_static_sandbox, solution("cppcheck-error"))
    assert result.status == "ok" and result.error_count >= 1
    assert "arrayIndexOutOfBounds" in {finding.id for finding in result.findings}


def test_syntax_error_is_tool_error(live_static_sandbox: DockerSandbox) -> None:
    result = cppcheck(live_static_sandbox, solution("syntax-error"))
    assert (result.status, result.reason) == ("tool_error", "unreadable")


@pytest.mark.parametrize(
    "line",
    [b'#line 1 "x.h"', b'# 1 "x.h"', b'#line 1 "../starter/main.cpp"', b'// \\\n#line 1 "x.h"'],
)
def test_line_directive_does_not_hide_an_error(
    live_static_sandbox: DockerSandbox, line: bytes
) -> None:
    result = cppcheck(live_static_sandbox, line + b"\n" + OUT_OF_BOUNDS)
    assert result.error_count == 1 and result.findings[0].file == "charging.cpp", result


MANY_CONFIGS = b"".join(b"#ifdef A%d\nint v%d;\n#endif\n" % (n, n) for n in range(14))


@pytest.mark.parametrize(
    "opening",
    [
        b"#if __GNUC__ >= 5",
        b"#if __GNUC_MINOR__ >= 1",
        b"#if __SIZEOF_INT__ >= 4",
        b"#if __OPTIMIZE__ > 0",
        b"#define X __cpp_constexpr\n#if X >= 1",
        MANY_CONFIGS + b"#ifdef __GNUC__",
    ],
)
def test_condition_true_for_gcc_does_not_hide_an_error(
    live_static_sandbox: DockerSandbox, opening: bytes
) -> None:
    result = cppcheck(live_static_sandbox, opening + b"\n" + OUT_OF_BOUNDS + b"#endif\n")
    assert [finding.id for finding in result.findings] == ["arrayIndexOutOfBounds"], result


def test_guard_against_an_old_gcc_is_not_an_error(live_static_sandbox: DockerSandbox) -> None:
    guard = b"#if __GNUC__ < 5\n#error old\n#endif\n"
    result = cppcheck(live_static_sandbox, guard + b"int f() { return 1; }\n")
    assert (result.status, result.findings) == ("ok", []), result


def test_header_in_an_include_dir_does_not_hide_an_error(
    live_static_sandbox: DockerSandbox,
) -> None:
    inp = make_input(
        submitted={
            "charging.cpp": b'#include "limits_bai.h"\nvoid f() { int a[SIZE]; a[5] = 1; }\n'
        },
        starter={"inc/limits_bai.h": b"#define SIZE 2\n"},
    )
    command = "g++ -std=c++17 -Iinc -o charging charging.cpp"
    inp = replace(inp, request=inp.request.model_copy(update={"compile_command": command}))
    result = run_cppcheck(live_static_sandbox, inp, SETTINGS.static, SETTINGS.sandbox)
    assert [finding.id for finding in result.findings if finding.severity == "error"] == [
        "arrayIndexOutOfBounds"
    ], result


@pytest.mark.anyio
async def test_exfiltration_leaves_no_trace(
    live_sandbox: DockerSandbox, live_static_sandbox: DockerSandbox
) -> None:
    secrets = [f"MARKER-{uuid.uuid4().hex}" for _ in range(3)]
    stdin, data, expected = (secret.encode() for secret in secrets)
    groups = [
        io_group(case("cong-khai", stdin=b"1\n")),
        io_group(
            case("an", stdin=stdin, inputs={"input.txt": data}, expected=expected),
            visibility="hidden",
            group_id=HIDDEN_ID,
        ),
    ]
    inp = make_input(
        mode="assessment",
        groups=groups,
        submitted={"charging.cpp": (LIVE / "exfiltrate.cpp").read_bytes()},
        starter={"main.cpp": b"void exfiltrate();\nint main() { exfiltrate(); }\n"},
    )
    result = await run_assessment_checks(
        inp, live_sandbox, live_static_sandbox, SETTINGS, ignore_progress, no_beat
    )
    text = result.model_dump_json(by_alias=True)
    assert [secret for secret in secrets if secret in text] == []

    public, hidden = result.tests.groups
    # Bài đã thật sự chạy và in ra thứ nó tìm được: "không lộ" không phải vì lượt chạy hỏng.
    assert public.cases[0].verdict == "wrong_output" and public.cases[0].exit_code == 0
    assert public.cases[0].stderr
    assert (hidden.status, hidden.passed, hidden.total) == ("ran", 0, 1)
    assert hidden.cases[0].model_dump(exclude_none=True) == {
        "name": "an",
        "verdict": "wrong_output",
    }


@pytest.mark.parametrize("name", ["reference", "high-ccn", "cppcheck-error"])
def test_hidden_io_reference_passes(live_sandbox: DockerSandbox, name: str) -> None:
    inp = sample_check_input(solution(name), include_driver=False)
    snapshot = inp.groups[0].snapshot.model_copy(
        update={"visibility": "hidden", "group_id": HIDDEN_ID}
    )
    files = load_test_group(safe_unzip(zip_dir(HIDDEN_IO_DIR), ZipLimits()), "io")
    inp = replace(inp, groups=[*inp.groups, GroupInput(snapshot=snapshot, files=files)])
    result = run_self_check(inp, live_sandbox, check_config(SETTINGS.sandbox), ignore_progress)
    public, hidden = result.tests.groups
    assert public.passed == public.total == 4
    assert (hidden.passed, hidden.total) == (4, 4), hidden.cases
