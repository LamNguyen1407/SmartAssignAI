from collections.abc import Mapping
from dataclasses import replace

import pytest

from runner.sandbox import (
    FakeSandbox,
    SandboxLimits,
    SandboxResult,
    SandboxRun,
    SandboxUnavailable,
    check_workspace_path,
    fake_result,
)

LIMITS = SandboxLimits(
    wall_s=1,
    memory_mb=256,
    cpus=1,
    pids=64,
    output_bytes=1024,
    file_size_bytes=1024,
    tmpfs_mb=16,
)
RUN = SandboxRun(argv=("g++", "-o", "a", "a.cpp"), cwd="b0", limits=LIMITS)
FILES = {"b0/a.cpp": b"int x;"}


def test_records_staged_files_and_runs() -> None:
    seen: list[Mapping[str, bytes]] = []

    def handler(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        seen.append(files)
        return fake_result(exit_code=1, stderr=b"err", oom_killed=True)

    sandbox = FakeSandbox(handler)
    with sandbox.workspace(FILES) as workspace:
        assert sandbox.open_workspaces == 1
        result = workspace.run(RUN)
    assert sandbox.open_workspaces == 0
    assert (result.exit_code, result.stderr, result.oom_killed) == (1, b"err", True)
    assert (result.timed_out, result.output_truncated) == (False, False)
    assert sandbox.runs == [RUN]
    assert sandbox.staged == seen == [FILES]


def test_handler_error_propagates_and_closes_workspace() -> None:
    def handler(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        raise RuntimeError("hỏng")

    sandbox = FakeSandbox(handler)
    with pytest.raises(RuntimeError, match="hỏng"), sandbox.workspace(FILES) as workspace:
        workspace.run(RUN)
    assert sandbox.open_workspaces == 0


@pytest.mark.parametrize("path", ["", "/etc/x", "../x", "a/../x", "a\\x", "a//x", "a/"])
def test_unsafe_paths_rejected(path: str) -> None:
    with pytest.raises(ValueError, match="đường dẫn"):
        check_workspace_path(path)
    sandbox = FakeSandbox(lambda run, files: fake_result())
    with pytest.raises(ValueError, match="đường dẫn"), sandbox.workspace({path: b""}):
        pass
    assert sandbox.staged == []


@pytest.mark.parametrize(
    "changes", [{"cwd": "b1"}, {"cwd": "b"}, {"stdin": "b0/input"}, {"cwd": "../b0"}]
)
def test_run_outside_staged_files_rejected(changes: dict[str, str]) -> None:
    # Bản Docker không có thư mục nào ngoài các file đã nạp.
    sandbox = FakeSandbox(lambda run, files: fake_result())
    with pytest.raises(ValueError, match="chưa nạp"), sandbox.workspace(FILES) as workspace:
        workspace.run(replace(RUN, **changes))
    assert sandbox.runs == []


def test_inputs_workspace_gives_cwd_and_stdin() -> None:
    sandbox = FakeSandbox(lambda run, files: fake_result(stdout=files["b0/a.cpp"]))
    with sandbox.workspace(FILES) as build, sandbox.workspace({"input": b"1", "d/x": b""}) as case:
        for cwd in ("", "d"):
            run = replace(RUN, cwd=cwd, stdin="input", inputs=case)
            assert build.run(run).stdout == FILES["b0/a.cpp"]
        assert [run.inputs for run in sandbox.runs] == [case, case]


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"cwd": "b0"}, "chưa nạp"),
        ({"stdin": "b0/a.cpp"}, "chưa nạp"),
        ({"writable": True}, "chỉ đọc"),
    ],
)
def test_run_with_inputs_checks_the_inputs_workspace(
    changes: dict[str, object], message: str
) -> None:
    sandbox = FakeSandbox(lambda run, files: fake_result())
    with sandbox.workspace(FILES) as build, sandbox.workspace({"input": b"1"}) as case:
        with pytest.raises(ValueError, match=message):
            build.run(replace(RUN, **{"cwd": "", "inputs": case, **changes}))
        with pytest.raises(ValueError, match="chưa nạp"):
            build.run(replace(RUN, cwd=""))
    assert sandbox.runs == []


def test_unavailable() -> None:
    sandbox = FakeSandbox(lambda run, files: fake_result())
    sandbox.ping()
    sandbox.unavailable = True
    with pytest.raises(SandboxUnavailable):
        sandbox.ping()
    with pytest.raises(SandboxUnavailable), sandbox.workspace({}):
        pass
