"""Ghim từng ràng buộc sandbox của spec mục 12.3 trên Docker thật; số trong ngoặc là số ràng buộc."""

import json
import socket
import time
import tracemalloc
from collections.abc import Callable, Iterator, Mapping
from dataclasses import replace
from pathlib import Path

import pytest
from docker_proxy import broken_log_proxy

from cpp.compile_command import SANITIZER_FLAGS
from runner.docker_sandbox import BASE_ENV, LABEL_RUNNER, DockerSandbox
from runner.pipeline import SANITIZER_ENV
from runner.sandbox import SandboxLimits, SandboxResult, SandboxRun, SandboxUnavailable, Workspace
from runner.sanitizer import leak_check_failed, parse_sanitizer_findings

pytestmark = pytest.mark.sandbox

LIVE = Path(__file__).parent / "live"
RUN = SandboxLimits(
    wall_s=1,
    memory_mb=256,
    cpus=1.0,
    pids=64,
    output_bytes=1_048_576,
    file_size_bytes=1_048_577,
    tmpfs_mb=64,
)
SANITIZED = SandboxLimits(
    wall_s=3,
    memory_mb=1024,
    cpus=1.0,
    pids=64,
    output_bytes=1_048_576,
    file_size_bytes=1_048_577,
    tmpfs_mb=64,
)
COMPILE = SandboxLimits(
    wall_s=60,
    memory_mb=1024,
    cpus=1.0,
    pids=64,
    output_bytes=1_048_576,
    file_size_bytes=67_108_864,
    tmpfs_mb=256,
)


def compile_in(workspace: Workspace, source: str, flags: tuple[str, ...] = ()) -> None:
    argv = ("g++", "-O0", *flags, "-o", "p", source)
    built = workspace.run(SandboxRun(argv=argv, cwd="b0", limits=COMPILE, writable=True))
    assert built.exit_code == 0, built.stderr.decode()


def run_program(
    sandbox: DockerSandbox,
    source: str,
    *,
    flags: tuple[str, ...] = (),
    limits: SandboxLimits = RUN,
    env: Mapping[str, str] | None = None,
) -> SandboxResult:
    files = {f"b0/{source}": (LIVE / source).read_bytes(), "case/.keep": b""}
    with sandbox.workspace(files) as workspace:
        compile_in(workspace, source, flags)
        run = SandboxRun(argv=("/work/b0/p",), cwd="case", limits=limits, env=env or {})
        return workspace.run(run)


def run_tool(sandbox: DockerSandbox, *argv: str) -> SandboxResult:
    with sandbox.workspace({"case/.keep": b""}) as workspace:
        return workspace.run(SandboxRun(argv=argv, cwd="case", limits=RUN))


def run_sanitized(sandbox: DockerSandbox, source: str) -> SandboxResult:
    return run_program(sandbox, source, flags=SANITIZER_FLAGS, limits=SANITIZED, env=SANITIZER_ENV)


def test_fresh_container_per_run(live_sandbox: DockerSandbox) -> None:  # (1)
    run = SandboxRun(argv=("cat", "/proc/sys/kernel/hostname"), cwd="case", limits=RUN)
    with live_sandbox.workspace({"case/.keep": b""}) as workspace:
        first, second = workspace.run(run), workspace.run(run)
    assert first.exit_code == second.exit_code == 0
    assert first.stdout.strip() and first.stdout != second.stdout


def test_no_network(live_sandbox: DockerSandbox) -> None:  # (2)
    devices = run_tool(live_sandbox, "cat", "/proc/net/dev").stdout.decode().splitlines()[2:]
    assert [line.split(":")[0].strip() for line in devices] == ["lo"]
    assert run_program(live_sandbox, "net.cpp").stdout == b"SAFE\n"


def test_rootfs_read_only_tmp_writable(live_sandbox: DockerSandbox) -> None:  # (3)
    mounts = run_tool(live_sandbox, "cat", "/proc/mounts").stdout.decode().splitlines()
    [root] = [line.split() for line in mounts if line.split()[1] == "/"]
    assert "ro" in root[3].split(",")
    # /var/tmp có mode 1777 nên chỉ rootfs chỉ đọc mới chặn được
    blocked = run_tool(live_sandbox, "touch", "/var/tmp/x")
    assert blocked.exit_code != 0 and b"Read-only file system" in blocked.stderr
    assert run_tool(live_sandbox, "touch", "/tmp/x").exit_code == 0


def test_no_shared_memory_or_message_queue(live_sandbox: DockerSandbox) -> None:  # (3)
    for path in ("/dev/shm/x", "/dev/mqueue/x"):
        assert run_tool(live_sandbox, "touch", path).exit_code != 0, path
    # Không có /dev/shm thì bản sanitizer vẫn dựng được và LeakSanitizer vẫn dò được.
    leak = run_sanitized(live_sandbox, "leak.cpp")
    assert leak.exit_code == 23 and not leak_check_failed(leak.stderr)
    assert [code for code, _ in parse_sanitizer_findings(leak.stderr)] == ["memory_leak"]


def test_case_dir_read_only(live_sandbox: DockerSandbox) -> None:  # (3b)
    result = run_tool(live_sandbox, "touch", "y")
    assert result.exit_code != 0 and b"Read-only file system" in result.stderr


def test_no_capabilities(live_sandbox: DockerSandbox) -> None:  # (4)
    status = run_tool(live_sandbox, "cat", "/proc/self/status").stdout.decode()
    values = dict(line.split(":\t", 1) for line in status.splitlines() if line.startswith("Cap"))
    # chỉ CapBnd chứng minh cap_drop: tiến trình không phải root luôn có CapEff 0
    for name in ("CapEff", "CapPrm", "CapBnd"):
        assert values[name] == "0000000000000000", name


def test_no_new_privileges(live_sandbox: DockerSandbox) -> None:  # (5)
    result = run_tool(live_sandbox, "grep", "NoNewPrivs", "/proc/self/status")
    assert result.stdout.split() == [b"NoNewPrivs:", b"1"]


def test_cpu_limited(live_sandbox: DockerSandbox) -> None:  # (6)
    assert run_tool(live_sandbox, "cat", "/sys/fs/cgroup/cpu.max").stdout == b"100000 100000\n"


def test_memory_limited(live_sandbox: DockerSandbox) -> None:  # (7)
    result = run_program(live_sandbox, "alloc.cpp")
    assert result.oom_killed is True and result.timed_out is False


def test_self_kill_is_not_out_of_memory(live_sandbox: DockerSandbox) -> None:  # S0-6
    result = run_tool(live_sandbox, "sh", "-c", "kill -KILL $$")
    assert result.exit_code == 137
    assert result.oom_killed is False and result.timed_out is False


def test_pids_limited(live_sandbox: DockerSandbox) -> None:  # (8)
    result = run_program(live_sandbox, "fork.cpp")
    assert result.exit_code == 0, result
    assert 0 < int(result.stdout) < 64


def test_output_limited(live_sandbox: DockerSandbox) -> None:  # (9)
    result = run_program(live_sandbox, "flood.cpp")
    assert result.output_truncated is True
    assert len(result.stdout) == RUN.output_bytes
    # 153 = SIGXFSZ: chỉ `ulimit fsize` mới giết; thiếu nó thì chương trình thoát 0 khi /tmp đầy
    assert result.exit_code == 153


def test_file_size_limited(live_sandbox: DockerSandbox) -> None:  # (9), S0-5
    script = "head -c 3000000 /dev/zero > /tmp/x; echo $?; wc -c < /tmp/x"
    result = run_tool(live_sandbox, "sh", "-c", script)
    assert result.stdout.split() == [b"153", str(RUN.file_size_bytes).encode()]


def test_procfd_flood_limited(live_sandbox: DockerSandbox) -> None:  # (9b)
    tracemalloc.start()
    try:
        result = run_program(live_sandbox, "procfd.cpp")
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert len(result.stdout) <= RUN.output_bytes
    # quá giờ thì chương trình chưa kịp in số byte; lúc đó chỉ còn trần ở trên
    written = int(result.stderr or b"0")
    if written:
        assert result.output_truncated is True
    assert peak < 8 * RUN.output_bytes


def test_docker_log_is_capped(live_sandbox: DockerSandbox) -> None:  # (9b), S0-8
    limits = replace(RUN, wall_s=5, output_bytes=65_536)  # trần log theo đó là 10 MiB
    result = run_program(live_sandbox, "procfd.cpp", limits=limits)
    assert int(result.stderr) > 3 * 10 * 1_048_576
    # log đã xoay vòng nên phần ghi đầu tiên không còn; thiếu trần thì nó nằm ngay đầu stdout
    assert b"FIRST" not in result.stdout


def test_empty_lines_survive_the_log_cap(live_sandbox: DockerSandbox) -> None:  # S0-8
    script = 'yes "" | head -c 1048576; yes "" | head -c 1048576 >&2'
    result = run_tool(live_sandbox, "sh", "-c", script)
    assert result.stdout == result.stderr == b"\n" * RUN.output_bytes
    assert result.output_truncated is False


def test_wall_time_limited(live_sandbox: DockerSandbox) -> None:  # (10)
    result = run_program(live_sandbox, "spin.cpp")
    assert result.timed_out is True
    assert result.duration_ms < 4000


def test_program_ignoring_term_is_killed(live_sandbox: DockerSandbox) -> None:  # (10)
    result = run_tool(live_sandbox, "sh", "-c", 'trap "" TERM; while :; do :; done')
    assert result.timed_out is True and result.oom_killed is False
    assert result.duration_ms < 4000


def test_program_that_stops_the_timeout_wrapper_is_killed(live_sandbox: DockerSandbox) -> None:
    # (10): `timeout` cùng uid với chương trình nên bị SIGSTOP được; chỉ còn hạn chờ ngoài
    started = time.monotonic()
    result = run_tool(live_sandbox, "sh", "-c", "kill -STOP $PPID; while :; do :; done")
    assert result.timed_out is True and result.oom_killed is False
    assert result.exit_code == 137  # `timeout` còn chạy thì đã trả 124
    assert result.duration_ms >= 10_000  # hạn 1 s cộng 10 s chờ thêm, trừ sai số đồng hồ
    assert time.monotonic() - started < 25


def test_runs_as_nobody(live_sandbox: DockerSandbox) -> None:  # (11)
    assert run_tool(live_sandbox, "id", "-u").stdout == b"65534\n"
    assert run_tool(live_sandbox, "id", "-g").stdout == b"65534\n"


def test_image_pinned(
    live_sandbox: DockerSandbox, monkeypatch: pytest.MonkeyPatch
) -> None:  # (12), S0-3
    client = live_sandbox._client
    used: list[str] = []
    create = client.api.create_container_from_config

    def recording(config, *args, **kwargs):
        used.append(config["Image"])
        response = create(config, *args, **kwargs)
        used.append(client.containers.get(response["Id"]).attrs["Image"])
        return response

    monkeypatch.setattr(client.api, "create_container_from_config", recording)
    assert run_tool(live_sandbox, "true").exit_code == 0
    assert "@sha256:" in live_sandbox.image
    assert set(used) == {live_sandbox.image, client.images.get(live_sandbox.image).id}


@pytest.mark.parametrize("tool", ["timeout", "head"])
def test_tools_present(live_sandbox: DockerSandbox, tool: str) -> None:  # S0-4
    assert run_tool(live_sandbox, tool, "--version").exit_code == 0


def test_stager_writes_volume(live_sandbox: DockerSandbox) -> None:  # S0-2
    with live_sandbox.workspace({"a/b.txt": b"x"}) as workspace:
        result = workspace.run(SandboxRun(argv=("cat", "b.txt"), cwd="a", limits=RUN))
    assert result.stdout == b"x"


def test_runner_identity_is_not_visible(live_sandbox: DockerSandbox) -> None:
    runner_id = live_sandbox._labels[LABEL_RUNNER]
    seen = run_tool(live_sandbox, "sh", "-c", "cat /proc/self/mountinfo /etc/hostname; env")
    text = seen.stdout.decode()
    assert " /work " in text
    assert runner_id not in text and socket.gethostname() not in text


def test_stdin_and_arguments_are_passed_verbatim(live_sandbox: DockerSandbox) -> None:
    with live_sandbox.workspace({"case/input": b"1 2\n"}) as workspace:
        read = SandboxRun(argv=("cat",), cwd="case", limits=RUN, stdin="case/input")
        assert workspace.run(read).stdout == b"1 2\n"
        argv = ("printf", "%s|", "a b", "$(id)", ";x", "*", "")
        shown = workspace.run(SandboxRun(argv=argv, cwd="case", limits=RUN))
    assert shown.stdout == b"a b|$(id)|;x|*||"


@pytest.mark.parametrize("code", [1, 120, 124, 255])
def test_exit_code_of_the_program(live_sandbox: DockerSandbox, code: int) -> None:
    result = run_tool(live_sandbox, "sh", "-c", f"exit {code}")
    assert result.exit_code == code
    assert not (result.timed_out or result.oom_killed or result.output_truncated)


def test_leak_detected(live_sandbox: DockerSandbox) -> None:  # S0-1, S0-7
    leak = run_sanitized(live_sandbox, "leak.cpp")
    assert leak.exit_code == 23 and not leak_check_failed(leak.stderr)
    assert parse_sanitizer_findings(leak.stderr) == [
        ("memory_leak", "Direct leak of 4000 byte(s) in 1 object(s) allocated from:")
    ]


def test_memory_error_detected(live_sandbox: DockerSandbox) -> None:
    result = run_sanitized(live_sandbox, "overflow.cpp")
    [(code, summary)] = parse_sanitizer_findings(result.stderr)
    assert code == "memory_error" and summary.startswith("heap-buffer-overflow on address 0x")


def test_undefined_behavior_detected(live_sandbox: DockerSandbox) -> None:
    result = run_sanitized(live_sandbox, "undefined.cpp")
    assert result.exit_code == 0
    assert parse_sanitizer_findings(result.stderr) == [
        (
            "undefined_behavior",
            "signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'",
        )
    ]


EVIDENCE_FLAGS = (
    "-fsanitize=address,undefined",
    "-fsanitize-undefined-trap-on-error",
    "-fno-omit-frame-pointer",
    "-g",
)
EVIDENCE_ENV = {
    "ASAN_OPTIONS": (
        "detect_leaks=1:abort_on_error=0:allocator_may_return_null=1:"
        "handle_sigill=2:handle_sigtrap=2:handle_segv=2:handle_sigbus=2:handle_sigfpe=2:"
        "atexit=1:log_path=/tmp/.san"
    ),
    "LSAN_OPTIONS": "exitcode=23:log_path=/tmp/.san",
}


@pytest.fixture(scope="module")
def evidence(live_sandbox: DockerSandbox) -> Iterator[Callable[[str], SandboxResult]]:
    """Dựng `evidence.cpp` một lần; mỗi lời gọi chạy một hành vi và chỉ lấy file báo cáo."""
    files = {"b0/evidence.cpp": (LIVE / "evidence.cpp").read_bytes(), "case/.keep": b""}
    with live_sandbox.workspace(files) as workspace:
        compile_in(workspace, "evidence.cpp", EVIDENCE_FLAGS)

        def run(behaviour: str) -> SandboxResult:
            result = workspace.run(
                SandboxRun(
                    argv=("/work/b0/p", behaviour),
                    cwd="case",
                    limits=SANITIZED,
                    env=EVIDENCE_ENV,
                    report_only=True,
                )
            )
            assert result.stdout == b"start\n", result  # chương trình đã chạy
            assert not (result.timed_out or result.oom_killed or result.output_truncated), result
            assert b"chu cua chuong trinh" not in result.stderr
            return result

        yield run


@pytest.mark.parametrize("behaviour", ["ub", "close-ub", "leak", "close-leak", "oob", "close-oob"])
def test_report_survives_a_closed_stderr(
    evidence: Callable[[str], SandboxResult], behaviour: str
) -> None:
    result = evidence(behaviour)
    assert b"ERROR: " in result.stderr, result
    # `exitcode` của LSan áp cho mọi lỗi mà ASan báo, không riêng rò rỉ.
    assert result.exit_code == 23


@pytest.mark.parametrize("behaviour", ["forge", "clean"])
def test_report_has_only_what_the_sanitizer_wrote(
    evidence: Callable[[str], SandboxResult], behaviour: str
) -> None:
    result = evidence(behaviour)
    assert result.exit_code == 0
    assert b"ERROR: " not in result.stderr and b"forged" not in result.stderr
    assert b"\nAddressSanitizer exit stats:" in b"\n" + result.stderr


@pytest.mark.parametrize(
    "behaviour", ["underscore-exit", "quick-exit", "exec", "syscall", "has-feature"]
)
def test_exit_that_skips_the_sanitizer_leaves_no_report(
    evidence: Callable[[str], SandboxResult], behaviour: str
) -> None:
    result = evidence(behaviour)
    assert (result.exit_code, result.stderr) == (0, b"")


def test_environment_is_the_allow_list(
    live_sandbox: DockerSandbox, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Cấu hình proxy của client Docker và môi trường của `runner` không vào container (D13)."""
    config = {"proxies": {"default": {"httpProxy": "http://user:fake-password@proxy.invalid:1"}}}
    (tmp_path / "config.json").write_text(json.dumps(config))
    monkeypatch.setenv("DOCKER_CONFIG", str(tmp_path))
    monkeypatch.setenv("MONGODB_URI", "mongodb://fake-secret")
    sandbox = DockerSandbox.from_env(
        image=live_sandbox.image, runner_id=live_sandbox._labels[LABEL_RUNNER]
    )
    result = run_tool(sandbox, "env")
    names = {line.split("=", 1)[0] for line in result.stdout.decode().splitlines()}
    image = sandbox._client.images.get(sandbox.image).attrs["Config"]["Env"]
    from_image = {entry.split("=", 1)[0] for entry in image}
    from_shell = {"HOSTNAME", "PWD", "OLDPWD", "SHLVL", "_"}
    assert names - from_image - from_shell == BASE_ENV.keys() - from_image
    assert b"fake-" not in result.stdout


@pytest.mark.parametrize("mode", ["cut", "stall"])
def test_broken_log_read_is_unavailable(
    live_sandbox: DockerSandbox, monkeypatch: pytest.MonkeyPatch, mode: str
) -> None:
    monkeypatch.setattr("runner.docker_sandbox._LOG_STALL_S", 1, raising=False)
    with broken_log_proxy(mode) as docker_host:
        monkeypatch.setenv("DOCKER_HOST", docker_host)
        sandbox = DockerSandbox.from_env(
            image=live_sandbox.image, runner_id=live_sandbox._labels[LABEL_RUNNER]
        )
        started = time.monotonic()
        with pytest.raises(SandboxUnavailable):
            run_tool(sandbox, "seq", "20000")
        assert time.monotonic() - started < 10
    # container và volume đã được dọn: fixture `live_sandbox` kiểm lúc kết thúc
