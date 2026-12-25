"""Ranh giới sandbox: mọi lần biên dịch, chạy code của sinh viên đi qua `Sandbox` (đồng bộ)."""

from collections.abc import Callable, Collection, Iterator, Mapping
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass, field
from typing import Protocol

WORK_ROOT = "/work"
CASE_ROOT = "/case"
# Sanitizer ghi báo cáo vào `<REPORT_PATH>.<pid>` khi `env` đặt `log_path` tới đây.
REPORT_PATH = "/tmp/.san"


@dataclass(frozen=True)
class SandboxLimits:
    wall_s: float
    memory_mb: int
    cpus: float
    pids: int
    output_bytes: int
    file_size_bytes: int
    tmpfs_mb: int


@dataclass(frozen=True)
class SandboxRun:
    """`cwd`, `stdin` tương đối với gốc workspace; `argv[0]` là `g++` hoặc nằm dưới `WORK_ROOT`.

    `inputs`: workspace thứ hai, gắn chỉ đọc vào `CASE_ROOT`; khi có, `cwd` và `stdin` tính theo nó
    và `cwd=""` là gốc của nó.
    `report_only`: bỏ stderr của chương trình, `SandboxResult.stderr` chỉ có file báo cáo ở
    `REPORT_PATH`, của chính chương trình trước, và dòng thống kê lúc thoát của tiến trình khác bị đổi
    đầu dòng. Chương trình cùng người dùng với wrapper nên vẫn cố ý ghi được file đó.
    """

    argv: tuple[str, ...]
    cwd: str
    limits: SandboxLimits
    stdin: str | None = None
    writable: bool = False
    env: Mapping[str, str] = field(default_factory=dict)
    report_only: bool = False
    inputs: "Workspace | None" = None


@dataclass(frozen=True)
class SandboxResult:
    exit_code: int | None
    stdout: bytes
    stderr: bytes
    timed_out: bool
    oom_killed: bool
    output_truncated: bool
    duration_ms: int


class SandboxUnavailable(Exception):
    """Không gọi được Docker hoặc thiếu image; job thử lại được."""


class Workspace(Protocol):
    def run(self, run: SandboxRun) -> SandboxResult: ...


class Sandbox(Protocol):
    image: str

    def ping(self) -> None: ...

    def image_id(self) -> str: ...

    def workspace(self, files: Mapping[str, bytes]) -> AbstractContextManager[Workspace]: ...

    def cleanup_leftovers(self) -> int: ...


def check_workspace_path(path: str) -> None:
    segments = path.split("/")
    if "\\" in path or "" in segments or ".." in segments:
        raise ValueError(f"đường dẫn trong workspace không hợp lệ: {path!r}")


def check_run(run: SandboxRun, files: Collection[str]) -> None:
    """`files`: file của workspace mà `cwd`, `stdin` tính theo (`inputs` nếu có)."""
    if run.inputs is not None and run.writable:
        raise ValueError("lượt chạy có `inputs` phải gắn workspace chỉ đọc")
    at_root = run.cwd == "" and run.inputs is not None
    if not at_root and not any(path.startswith(f"{run.cwd}/") for path in files):
        raise ValueError(f"cwd chưa nạp vào workspace: {run.cwd!r}")
    if run.stdin is not None and run.stdin not in files:
        raise ValueError(f"stdin chưa nạp vào workspace: {run.stdin!r}")


Handler = Callable[[SandboxRun, Mapping[str, bytes]], SandboxResult]


class FakeSandbox:
    """Bản giả cho test: ghi lại file đã nạp và từng lượt chạy, kết quả do `handler` quyết định."""

    def __init__(self, handler: Handler, *, image: str = "fake@sha256:" + "0" * 64) -> None:
        self.image = image
        self.unavailable = False
        self.staged: list[dict[str, bytes]] = []
        self.runs: list[SandboxRun] = []
        self.open_workspaces = 0
        self.cleanups = 0
        self._handler = handler

    def ping(self) -> None:
        if self.unavailable:
            raise SandboxUnavailable("sandbox giả đang tắt")

    def image_id(self) -> str:
        return f"id của {self.image}"

    def cleanup_leftovers(self) -> int:
        self.cleanups += 1
        return 0

    @contextmanager
    def workspace(self, files: Mapping[str, bytes]) -> Iterator[Workspace]:
        self.ping()
        for path in files:
            check_workspace_path(path)
        staged = dict(files)
        self.staged.append(staged)
        self.open_workspaces += 1
        try:
            yield _FakeWorkspace(self.runs, self._handler, staged)
        finally:
            self.open_workspaces -= 1


@dataclass(frozen=True, eq=False)
class _FakeWorkspace:
    runs: list[SandboxRun]
    handler: Handler
    files: Mapping[str, bytes]

    def run(self, run: SandboxRun) -> SandboxResult:
        inputs = self if run.inputs is None else run.inputs
        assert isinstance(inputs, _FakeWorkspace)
        check_run(run, inputs.files)
        self.runs.append(run)
        return self.handler(run, self.files)


def fake_result(
    exit_code: int | None = 0, stdout: bytes = b"", stderr: bytes = b"", **flags: bool
) -> SandboxResult:
    """`flags`: `timed_out`, `oom_killed`, `output_truncated`."""
    limits = {"timed_out": False, "oom_killed": False, "output_truncated": False, **flags}
    return SandboxResult(exit_code=exit_code, stdout=stdout, stderr=stderr, duration_ms=5, **limits)
