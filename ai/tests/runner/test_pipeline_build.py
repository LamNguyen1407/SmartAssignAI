from dataclasses import replace

import pytest
from pipeline_fixtures import (
    FakeClock,
    case,
    driver_group,
    ignore_progress,
    io_group,
    make_config,
    make_input,
    scripted,
)

from cpp.compile_command import SANITIZER_FLAGS
from runner.pipeline import LeaseLost, StagedFilesTooLarge, run_self_check
from runner.sandbox import FakeSandbox, SandboxResult, SandboxRun, fake_result

CONFIG = make_config()


def compiled_dirs(sandbox: FakeSandbox) -> list[str]:
    return [run.cwd for run in sandbox.runs if run.argv[0] == "g++"]


@pytest.mark.parametrize("oversized", [frozenset(), frozenset({"charging.cpp"})])
def test_rules_blocked_skips_sandbox(oversized: frozenset[str]) -> None:
    sandbox = scripted({})
    stages: list[str] = []
    result = run_self_check(
        make_input(submitted={}, oversized=oversized), sandbox, CONFIG, stages.append
    )
    assert sandbox.staged == []
    assert stages == ["rules"]
    assert result.rules.violations[0].code == ("file_too_large" if oversized else "missing_file")
    assert result.compile.status == result.compile.sanitizer.status == "skipped"
    [group] = result.tests.groups
    assert (group.status, group.skipped_reason) == ("skipped", "rules_blocked")
    assert (group.passed, group.total, group.cases) == (0, 2, [])
    assert (result.tests.memory.checked, result.tests.memory.skipped_reason) == (
        False,
        "rules_blocked",
    )
    summary = result.summary
    assert (summary.rules_ok, summary.compile_ok, summary.memory_clean) == (False, False, None)
    assert (summary.tests_passed, summary.tests_total) == (0, 2)


def test_other_violations_still_compile() -> None:
    sandbox = scripted({})
    submitted = {"charging.cpp": b"#include <vector>\n"}
    result = run_self_check(make_input(submitted=submitted), sandbox, CONFIG, ignore_progress)
    assert (result.summary.rules_ok, result.summary.compile_ok) == (False, True)


def test_build_overlays_only_submit_files() -> None:
    sandbox = scripted({})
    submitted = {"charging.cpp": b"X", "main.cpp": b"EVIL"}
    starter = {"main.cpp": b"MAIN", "charging.cpp": b"STUB", "data/log.txt": b"L"}
    run_self_check(
        make_input(submitted=submitted, starter=starter), sandbox, CONFIG, ignore_progress
    )
    staged = sandbox.staged[0]
    for build in ("b0", "b0s"):
        assert staged[f"{build}/charging.cpp"] == b"X"
        assert staged[f"{build}/main.cpp"] == b"MAIN"
        assert staged[f"{build}/data/log.txt"] == b"L"
    assert not [files for files in sandbox.staged if b"EVIL" in files.values()]


def test_submit_file_replaces_starter_folder_of_the_same_name() -> None:
    sandbox = scripted({})
    starter = {"main.cpp": b"MAIN", "charging.cpp/old.txt": b"OLD"}
    run_self_check(make_input(starter=starter), sandbox, CONFIG, ignore_progress)
    staged = sandbox.staged[0]
    assert [path for path in staged if path.startswith("b0/")] == [
        "b0/main.cpp",
        "b0/charging.cpp",
    ]


def test_compile_then_sanitizer() -> None:
    sandbox = scripted({})
    result = run_self_check(make_input(), sandbox, CONFIG, ignore_progress)
    plain, sanitized = sandbox.runs[:2]
    assert plain == SandboxRun(
        argv=(
            *("g++", "-std=c++17", "-Wall", "-Wextra", "-O2"),
            *("-o", "charging", "main.cpp", "charging.cpp"),
        ),
        cwd="b0",
        limits=CONFIG.compile_limits,
        writable=True,
    )
    assert sanitized.argv == plain.argv + SANITIZER_FLAGS
    assert (sanitized.cwd, sanitized.writable) == ("b0s", True)
    assert (result.compile.ok, result.compile.status) == (True, "ok")
    assert result.compile.sanitizer.ok is True


def test_compile_failure() -> None:
    error = b"charging.cpp:3:1: error: x\n"
    sandbox = scripted({"b0": lambda run: fake_result(1, stderr=error)})
    result = run_self_check(make_input(), sandbox, CONFIG, ignore_progress)
    assert (result.compile.ok, result.compile.status) == (False, "failed")
    assert (result.compile.exit_code, result.compile.log) == (1, error.decode())
    assert result.compile.sanitizer.status == "skipped"
    assert compiled_dirs(sandbox) == ["b0"]
    [group] = result.tests.groups
    assert (group.skipped_reason, group.build, group.total) == ("compile_failed", None, 2)
    assert (result.tests.memory.checked, result.tests.memory.skipped_reason) == (
        False,
        "compile_failed",
    )


@pytest.mark.parametrize("stderr", [b"e" * 20_000, b"\xff" * 5_000, "lỗi ".encode() * 4_000])
def test_compile_log_truncated(stderr: bytes) -> None:
    sandbox = scripted({"b0": lambda run: fake_result(1, stdout=b"out|", stderr=stderr)})
    result = run_self_check(make_input(), sandbox, CONFIG, ignore_progress)
    assert 8_100 < len(result.compile.log.encode()) <= 8_192
    assert result.compile.log.startswith("out|")
    assert result.compile.log_truncated is True


@pytest.mark.parametrize(
    ("outcome", "status"),
    [
        (fake_result(137, timed_out=True, oom_killed=True), "time_limit"),
        (fake_result(137, oom_killed=True), "memory_limit"),
        (fake_result(153, output_truncated=True), "output_limit"),
        (fake_result(1, output_truncated=True), "failed"),
    ],
)
def test_compile_limits_map_to_status(outcome: SandboxResult, status: str) -> None:
    result = run_self_check(
        make_input(), scripted({"b0": lambda run: outcome}), CONFIG, ignore_progress
    )
    assert (result.compile.ok, result.compile.status) == (False, status)


def test_long_warning_log_does_not_fail_the_build() -> None:
    sandbox = scripted({"b0": lambda run: fake_result(0, stderr=b"w", output_truncated=True)})
    result = run_self_check(make_input(), sandbox, CONFIG, ignore_progress)
    assert (result.compile.status, result.compile.log_truncated) == ("ok", True)


def test_driver_group_gets_own_build_and_io_reuses_b0() -> None:
    sandbox = scripted({})
    groups = [io_group(), io_group(), driver_group()]
    result = run_self_check(make_input(groups=groups), sandbox, CONFIG, ignore_progress)
    assert compiled_dirs(sandbox) == ["b0", "b0s", "b1", "b1s"]
    main, driver = sandbox.staged[:2]
    assert driver["b1/driver.cpp"] == driver["b1s/driver.cpp"] == b"DRIVER"
    assert driver["b1/charging.cpp"] == main["b0/charging.cpp"]
    assert b"DRIVER" not in main.values()
    assert sandbox.runs[2].argv == ("g++", "-o", "driver", "driver.cpp", "charging.cpp")
    assert [group.build and group.build.status for group in result.tests.groups] == [
        None,
        None,
        "ok",
    ]


def test_io_group_with_other_command_gets_own_build() -> None:
    command = "g++ -o other main.cpp charging.cpp"
    sandbox = scripted({})
    groups = [io_group(compile_command=command), io_group(compile_command=command)]
    run_self_check(make_input(groups=groups), sandbox, CONFIG, ignore_progress)
    assert compiled_dirs(sandbox) == ["b0", "b0s", "b1", "b1s"]


def test_progress_and_lease_lost() -> None:
    stages: list[str] = []
    run_self_check(make_input(groups=[]), scripted({}), CONFIG, stages.append)
    assert stages == ["rules", "compile", "compile", "compile", "tests"]

    calls: list[str] = []

    def lose_lease(stage: str) -> None:
        calls.append(stage)
        if len(calls) == 2:
            raise LeaseLost

    sandbox = scripted({})
    with pytest.raises(LeaseLost):
        run_self_check(make_input(), sandbox, CONFIG, lose_lease)
    assert calls == ["rules", "compile"]
    assert (sandbox.staged, sandbox.open_workspaces, sandbox.runs) == ([], 0, [])


def test_deadline_stops_group_builds() -> None:
    clock = FakeClock()

    def slow_build(run: SandboxRun) -> SandboxResult:
        clock.now += CONFIG.job_timeout_s
        return fake_result()

    sandbox = scripted({"b0": slow_build})
    result = run_self_check(
        make_input(groups=[driver_group(case("t1"), case("t2"))]),
        sandbox,
        CONFIG,
        ignore_progress,
        clock=clock,
    )
    assert compiled_dirs(sandbox) == ["b0"]
    assert len(sandbox.staged) == 1
    assert result.compile.ok is True
    assert result.compile.sanitizer.status == "skipped"
    [group] = result.tests.groups
    assert (group.status, group.skipped_reason) == ("skipped", "job_time_limit")
    assert (group.total, group.cases, group.build) == (2, [], None)


def test_rules_respect_the_job_deadline() -> None:
    clock = FakeClock()
    sandbox = scripted({})

    def slow_start(stage: str) -> None:
        clock.now += CONFIG.job_timeout_s

    result = run_self_check(make_input(), sandbox, CONFIG, slow_start, clock=clock)
    assert [item.code for item in result.rules.violations] == ["analysis_timeout"]
    assert result.tests.groups[0].skipped_reason == "rules_blocked"
    assert sandbox.staged == []


def test_no_starter() -> None:
    sandbox = scripted({})
    run_self_check(make_input(starter={}), sandbox, CONFIG, ignore_progress)
    staged = sandbox.staged[0]
    assert [path for path in staged if path.startswith("b0/")] == ["b0/charging.cpp"]


def test_builds_of_one_job_share_the_cap() -> None:
    config = replace(CONFIG, staged_max_bytes=1_048_576)
    starter = {"main.cpp": b"MAIN", "data.bin": b"x" * 409_600}
    sandbox = scripted({})
    run_self_check(make_input(starter=starter), sandbox, config, ignore_progress)
    assert compiled_dirs(sandbox) == ["b0", "b0s"]

    refused = scripted({})
    inp = make_input(starter=starter, groups=[io_group(), driver_group()])
    with pytest.raises(StagedFilesTooLarge, match=r"1\.6 MiB.*2 bản dựng"):
        run_self_check(inp, refused, config, ignore_progress)
    assert refused.staged == []


def test_default_cap_allows_one_build_of_the_largest_starter() -> None:
    sandbox = scripted({})
    starter = {"main.cpp": b"MAIN", "data.bin": b"x" * (20_971_520 - 4)}
    result = run_self_check(make_input(starter=starter), sandbox, CONFIG, ignore_progress)
    assert result.summary.compile_ok
