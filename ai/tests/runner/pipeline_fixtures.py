"""Đầu vào mẫu cho test của `run_self_check`; không cần Docker."""

import json
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

from runner.archive import GroupFiles, TestCaseSpec
from runner.models import AssessmentRequest, TestGroupSnapshot
from runner.pipeline import CheckConfig, CheckInput, GroupInput
from runner.sandbox import FakeSandbox, SandboxLimits, SandboxResult, SandboxRun, fake_result

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
OK_OUTPUT = b"ok\n"
STARTER = {"main.cpp": b"MAIN", "charging.h": b"HEADER", "sessions.txt": b"LOG"}
# Workspace của case không mang tên case; file này để test nhận ra lượt chạy thuộc case nào.
CASE_FILE = "case-name"
SUBMITTED = {"charging.cpp": b'#include "charging.h"\n'}


def case(
    name: str,
    *,
    args: Sequence[str] = (),
    stdin: bytes | None = None,
    inputs: Mapping[str, bytes] | None = None,
    expected: bytes = OK_OUTPUT,
    exit_code: int = 0,
) -> TestCaseSpec:
    marked = {**(inputs or {}), CASE_FILE: name.encode()}
    return TestCaseSpec(name, tuple(args), stdin, marked, expected, exit_code)


def case_name(run: SandboxRun) -> str:
    return run.inputs.files[CASE_FILE].decode()


CASES = (
    case("piped", stdin=b"STDIN"),
    case("sample", args=["input.txt"], inputs={"input.txt": b"IN"}),
)


def io_group(*cases: TestCaseSpec, **snapshot: Any) -> GroupInput:
    raw = json.loads((EXAMPLES / "assessment-request.json").read_text("utf-8"))["testGroups"][0]
    base = TestGroupSnapshot.model_validate(raw)
    return GroupInput(
        snapshot=base.model_copy(update=snapshot),
        files=GroupFiles(sources={}, cases=cases or CASES),
    )


def driver_group(*cases: TestCaseSpec, **snapshot: Any) -> GroupInput:
    changes = {
        "group_id": "65f0c0ffee000000000e0002",
        "kind": "driver",
        "compile_command": "g++ -o driver driver.cpp charging.cpp",
        **snapshot,
    }
    return GroupInput(
        snapshot=io_group(**changes).snapshot,
        files=GroupFiles(sources={"driver.cpp": b"DRIVER"}, cases=cases or (case("t1"),)),
    )


def make_input(*, mode: str = "self_check", **overrides: Any) -> CheckInput:
    raw = json.loads((EXAMPLES / "assessment-request.json").read_text("utf-8"))
    groups = overrides.pop("groups", [io_group()])
    request = AssessmentRequest.model_validate(raw).model_copy(
        update={"mode": mode, "test_groups": [group.snapshot for group in groups]}
    )
    fields = {"request": request, "submitted": SUBMITTED, "starter": STARTER, "groups": groups}
    return CheckInput(**{**fields, **overrides})


def make_config() -> CheckConfig:
    def limits(wall_s: float, memory_mb: int) -> SandboxLimits:
        return SandboxLimits(
            wall_s=wall_s,
            memory_mb=memory_mb,
            cpus=1,
            pids=64,
            output_bytes=1_048_576,
            file_size_bytes=16_777_216,
            tmpfs_mb=64,
        )

    return CheckConfig(
        compile_limits=limits(30, 1024),
        run_limits=limits(1, 256),
        sanitizer_limits=limits(3, 1024),
        max_submit_file_bytes=262_144,
        sanitizer_time_factor=3,
    )


def scripted(handlers: dict[str, Callable[[SandboxRun], SandboxResult]]) -> FakeSandbox:
    """Chọn handler theo thư mục build (`b0`, `b0s`…) hoặc tên case; còn lại đều thành công."""

    def handle(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        compiling = run.argv[0] == "g++"
        key = run.cwd if compiling else case_name(run)
        if key in handlers:
            return handlers[key](run)
        return fake_result() if compiling else fake_result(stdout=OK_OUTPUT)

    return FakeSandbox(handle)


def ignore_progress(stage: str) -> None:
    pass


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now
