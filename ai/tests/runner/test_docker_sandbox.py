import io
import json
import logging
import re
import tarfile
import tracemalloc
from collections.abc import Iterator
from pathlib import Path

import docker
import pytest
from docker.errors import APIError, DockerException, ImageNotFound
from fake_docker import FakeDockerClient, Outcome, log_frame
from requests import Response
from requests.exceptions import ChunkedEncodingError, ReadTimeout
from requests.exceptions import ConnectionError as RequestsConnectionError

from runner.docker_sandbox import (
    BASE_ENV,
    DEFAULT_SANDBOX_IMAGE,
    LABEL_RUNNER,
    LABEL_SANDBOX,
    REPORT_WRAPPER,
    WRAPPER,
    DockerSandbox,
    SandboxImageMissing,
)
from runner.sandbox import (
    REPORT_PATH,
    SandboxLimits,
    SandboxResult,
    SandboxRun,
    SandboxUnavailable,
)

OUTPUT_BYTES = 65_536
FILES = {"b0/a.cpp": b"int main(){}", "g0/basic/input": b"1\n"}
LABELS = {LABEL_SANDBOX: "1", LABEL_RUNNER: "me"}


def limits(**overrides: object) -> SandboxLimits:
    base = {
        "wall_s": 1,
        "memory_mb": 256,
        "cpus": 1.0,
        "pids": 64,
        "output_bytes": OUTPUT_BYTES,
        "file_size_bytes": OUTPUT_BYTES + 1,
        "tmpfs_mb": 64,
    }
    return SandboxLimits(**{**base, **overrides})


def a_run(**overrides: object) -> SandboxRun:
    base = {"argv": ("/work/b0/a", "x y"), "cwd": "g0/basic", "limits": limits()}
    return SandboxRun(**{**base, **overrides})


def make(client: FakeDockerClient) -> DockerSandbox:
    return DockerSandbox(client, image=DEFAULT_SANDBOX_IMAGE, runner_id="me")


def run_once(client: FakeDockerClient, **overrides: object) -> SandboxResult:
    with make(client).workspace(FILES) as workspace:
        return workspace.run(a_run(**overrides))


def api_error(status: int) -> APIError:
    response = Response()
    response.status_code = status
    return APIError("lỗi", response=response)


def test_run_container_has_every_lock() -> None:
    client = FakeDockerClient()
    run_once(client, stdin="g0/basic/input")
    [container] = client.containers.runs
    options = container.options
    assert options["network_mode"] == options["ipc_mode"] == "none"
    assert options["read_only"] is True
    assert options["cap_drop"] == ["ALL"]
    assert options["security_opt"] == ["no-new-privileges"]
    assert options["user"] == "65534:65534"
    assert options["init"] is True
    assert options["pids_limit"] == 64
    assert options["mem_limit"] == options["memswap_limit"] == "256m"
    assert options["nano_cpus"] == 1_000_000_000
    ulimits = {limit.name: (limit.soft, limit.hard) for limit in options["ulimits"]}
    assert ulimits == {
        "fsize": (OUTPUT_BYTES + 1, OUTPUT_BYTES + 1),
        "core": (0, 0),
        "msgqueue": (0, 0),
    }
    assert options["log_config"].type == "json-file"
    assert options["log_config"].config == {"max-size": "10m", "max-file": "1"}
    assert options["tmpfs"] == {"/tmp": "rw,nosuid,nodev,noexec,size=64m,mode=1777"}
    [volume] = client.volumes.created
    assert options["volumes"] == {volume.name: {"bind": "/work", "mode": "ro"}}
    # Chương trình đọc được tên volume ở /proc/self/mountinfo; nhãn thì không.
    assert re.fullmatch(r"sbx-[0-9a-f]{12}", volume.name) and volume.labels == LABELS
    assert options["working_dir"] == "/work"
    assert options["labels"] == LABELS
    assert "@sha256:" in container.image
    assert not options.keys() & {"privileged", "cap_add", "devices", "ports", "pid_mode"}
    assert container.command == [
        "/bin/sh", "-c", WRAPPER, "sbx",
        "/work/g0/basic", "1", "/work/g0/basic/input", str(OUTPUT_BYTES + 1),
        "/work/b0/a", "x y",
    ]  # fmt: skip
    assert client.wait_timeouts == [11]


def test_report_only_changes_nothing_but_the_wrapper() -> None:
    client = FakeDockerClient()
    with make(client).workspace(FILES) as workspace:
        workspace.run(a_run())
        workspace.run(a_run(report_only=False))
        workspace.run(a_run(report_only=True))
    default, plain, report = client.containers.runs
    assert default.command == plain.command
    assert (plain.command[2], report.command[2]) == (WRAPPER, REPORT_WRAPPER)
    assert plain.command[:2] + plain.command[3:] == report.command[:2] + report.command[3:]
    # `Ulimit`, `LogConfig` là dict nên so sánh được theo giá trị.
    assert default.options == plain.options == report.options


def test_report_wrapper_reads_the_report_path_instead_of_stderr() -> None:
    assert "2>/dev/null; rc=$?" in REPORT_WRAPPER and "/tmp/.err" not in REPORT_WRAPPER
    assert f"{REPORT_PATH}.*" in REPORT_WRAPPER
    assert REPORT_PATH not in WRAPPER


@pytest.mark.parametrize(
    ("output_bytes", "size"), [(1, "1m"), (65_536, "10m"), (1_048_576, "160m"), (2_097_152, "320m")]
)
def test_log_cap_follows_the_output_limit(output_bytes: int, size: str) -> None:
    client = FakeDockerClient()
    run_once(client, limits=limits(output_bytes=output_bytes))
    assert client.containers.runs[0].options["log_config"].config["max-size"] == size


def test_stdin_defaults_to_dev_null() -> None:
    client = FakeDockerClient()
    run_once(client)
    assert client.containers.runs[0].command[6] == "/dev/null"


def test_compile_mounts_workspace_rw() -> None:
    client = FakeDockerClient()
    run_once(client, argv=("g++", "-o", "a", "a.cpp"), cwd="b0", writable=True)
    [mount] = client.containers.runs[0].options["volumes"].values()
    assert mount == {"bind": "/work", "mode": "rw"}


def test_inputs_volume_is_mounted_read_only_at_case() -> None:
    client = FakeDockerClient()
    with make(client).workspace(FILES) as build, make(client).workspace({"input": b"1"}) as case:
        build.run(a_run(cwd="", stdin="input", inputs=case))
        build.run(a_run())
    with_inputs, without = client.containers.runs
    work, inputs = client.volumes.created
    assert with_inputs.options["volumes"] == {
        work.name: {"bind": "/work", "mode": "ro"},
        inputs.name: {"bind": "/case", "mode": "ro"},
    }
    assert with_inputs.command[4:7] == ["/case/", "1", "/case/input"]
    # Ngoài chỗ gắn input, mọi khoá giống hệt.
    assert {**with_inputs.options, "volumes": None} == {**without.options, "volumes": None}
    assert client.containers.items == [] and client.volumes.items == []


@pytest.mark.parametrize(
    "bad", [{"writable": True}, {"cwd": "b0"}, {"cwd": "../work"}, {"stdin": "b0/a.cpp"}]
)
def test_bad_run_with_inputs_rejected(bad: dict[str, object]) -> None:
    client = FakeDockerClient()
    with make(client).workspace(FILES) as build, make(client).workspace({"input": b"1"}) as case:
        with pytest.raises(ValueError):
            build.run(a_run(**{"cwd": "", "inputs": case, **bad}))
        with pytest.raises(ValueError):
            build.run(a_run(cwd=""))
    assert client.containers.runs == []


def test_new_container_per_run() -> None:
    client = FakeDockerClient()
    with make(client).workspace(FILES) as workspace:
        workspace.run(a_run())
        workspace.run(a_run())
    first, second = client.containers.runs
    assert first.events.count("remove") == second.events.count("remove") == 1
    assert client.containers.items == [] and client.volumes.items == []


@pytest.mark.parametrize("error", [ReadTimeout("x"), RequestsConnectionError("x")])
def test_wait_timeout_kills_and_removes(error: Exception) -> None:
    client = FakeDockerClient(Outcome(exit_code=137), errors={"wait": error})
    result = run_once(client)
    assert result.timed_out is True
    events = client.containers.runs[0].events
    assert events.index("kill") < events.index("remove")


def test_wait_error_on_finished_container_is_a_normal_result() -> None:
    errors = {"wait": ReadTimeout("x"), "kill": api_error(409)}
    result = run_once(FakeDockerClient(Outcome(stdout=[b"ok\n"]), errors=errors))
    assert (result.exit_code, result.stdout, result.timed_out) == (0, b"ok\n", False)


@pytest.mark.parametrize("error", [RequestsConnectionError("x"), api_error(500)])
def test_kill_failure_is_unavailable(error: Exception) -> None:
    client = FakeDockerClient(errors={"wait": ReadTimeout("x"), "kill": error})
    with pytest.raises(SandboxUnavailable):
        run_once(client)
    assert client.containers.items == [] and client.volumes.items == []


def test_log_read_is_capped() -> None:
    def flood() -> Iterator[bytes]:
        for _ in range(10_000):
            yield b"x" * 16_384

    client = FakeDockerClient(Outcome(stdout=flood()))
    result = run_once(client)
    stream = client.containers.runs[0].streams[0]
    assert stream.taken <= OUTPUT_BYTES // 16_384 + 2
    assert all(s.closed for s in client.containers.runs[0].streams)
    assert len(result.stdout) == OUTPUT_BYTES
    assert result.output_truncated is True


@pytest.mark.parametrize(
    "bad", [{"cwd": "nope"}, {"cwd": "g0/bas"}, {"cwd": "../etc"}, {"stdin": "g0/basic/other"}]
)
def test_unknown_cwd_or_stdin_rejected(bad: dict[str, str]) -> None:
    client = FakeDockerClient()
    with pytest.raises(ValueError):
        run_once(client, **bad)
    assert client.containers.runs == []


def test_bad_workspace_path_rejected() -> None:
    client = FakeDockerClient()
    with pytest.raises(ValueError), make(client).workspace({"../x": b""}):
        pass
    assert client.volumes.created == []


def test_runner_env_never_forwarded(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MONGODB_URI", "mongodb://secret")
    client = FakeDockerClient()
    run_once(client, env={"ASAN_OPTIONS": "detect_leaks=1"})
    for container in client.containers.created:
        environment = container.options.get("environment", {})
        assert "MONGODB_URI" not in environment
        assert not any("secret" in value for value in environment.values())
    assert client.containers.runs[0].options["environment"] == {
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "HOME": "/tmp",
        "TMPDIR": "/tmp",
        "ASAN_OPTIONS": "detect_leaks=1",
    }
    with pytest.raises(ValueError):
        run_once(client, env={"MONGODB_URI": "x"})
    assert len(client.containers.runs) == 1


def test_stage_tar_layout() -> None:
    client = FakeDockerClient()
    with pytest.raises(RuntimeError), make(client).workspace(FILES):
        [volume] = client.volumes.items
        raise RuntimeError("test")
    [stager] = client.containers.stagers
    assert stager.events == ["put_archive", "remove"]
    assert stager.options["volumes"] == {volume.name: {"bind": "/work", "mode": "rw"}}
    assert stager.options["network_mode"] == "none" and stager.options["labels"] == LABELS
    [(path, data)] = stager.archives
    assert path == "/work"
    with tarfile.open(fileobj=io.BytesIO(b"".join(data))) as archive:
        members = {m.name: m for m in archive.getmembers()}
        assert {n: m.mode for n, m in members.items() if m.isdir()} == {
            "b0": 0o777,
            "g0": 0o777,
            "g0/basic": 0o777,
        }
        assert {n: m.mode for n, m in members.items() if m.isfile()} == dict.fromkeys(FILES, 0o644)
        assert {n: archive.extractfile(n).read() for n in FILES} == FILES
    assert client.volumes.items == []


def test_staging_does_not_hold_the_whole_tar_in_memory() -> None:
    # Mỗi nhóm driver chép cả file khung (tới 20 MiB) vào hai thư mục build: 50 nhóm là 2 GiB tar.
    shared = bytes(1_048_576)
    files = {f"b{index}/data.bin": shared for index in range(64)}
    tracemalloc.start()
    try:
        with make(FakeDockerClient()).workspace(files):
            pass
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert peak < 8 * 1_048_576


def test_volume_removed_when_run_fails() -> None:
    client = FakeDockerClient(errors={"start": api_error(500)})
    with pytest.raises(SandboxUnavailable):
        run_once(client)
    assert client.containers.items == [] and client.volumes.items == []


def test_cleanup_only_own_label() -> None:
    client = FakeDockerClient()
    for runner in ("me", "other"):
        labels = {LABEL_SANDBOX: "1", LABEL_RUNNER: runner}
        client.containers.create("img", ["sh"], labels=labels)
        client.volumes.create(f"v-{runner}", labels=labels)
    assert make(client).cleanup_leftovers() == 2
    assert [c.labels[LABEL_RUNNER] for c in client.containers.items] == ["other"]
    assert [v.name for v in client.volumes.items] == ["v-other"]
    expected = [{"label": ["io.smartassign.runner=me"]}]
    assert client.containers.filters == client.volumes.filters == expected


@pytest.mark.parametrize(
    "call",
    [
        "ping", "images.get", "volumes.create", "put_archive", "create", "start", "reload",
        "logs", "remove", "volume.remove",
    ],
)  # fmt: skip
@pytest.mark.parametrize(
    "error", [RequestsConnectionError("x"), DockerException("x"), api_error(500)]
)
def test_docker_errors_map_to_unavailable(call: str, error: Exception) -> None:
    client = FakeDockerClient(errors={call: error})
    with pytest.raises(SandboxUnavailable):
        make(client).ping()
        run_once(client)


@pytest.mark.parametrize("call", ["containers.list", "volumes.list"])
def test_cleanup_error_is_unavailable(call: str) -> None:
    client = FakeDockerClient(errors={call: RequestsConnectionError("x")})
    with pytest.raises(SandboxUnavailable):
        make(client).cleanup_leftovers()


def test_failed_remove_does_not_hide_the_first_error(caplog: pytest.LogCaptureFixture) -> None:
    client = FakeDockerClient(errors={"volume.remove": RequestsConnectionError("x")})
    with (
        caplog.at_level(logging.WARNING),
        pytest.raises(RuntimeError, match="lỗi đầu"),
        make(client).workspace(FILES),
    ):
        raise RuntimeError("lỗi đầu")
    [record] = caplog.records
    assert record.getMessage() == "sandbox_remove_failed" and record.exc_info is None
    assert record.fields["error"] == "ConnectionError" and record.fields["action"]


def test_from_env_failure_names_docker_host(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DOCKER_HOST", "unix:///nonexistent")
    with pytest.raises(SandboxUnavailable, match="DOCKER_HOST"):
        DockerSandbox.from_env(image=DEFAULT_SANDBOX_IMAGE, runner_id="me")


@pytest.mark.parametrize(
    ("outcome", "flags"),
    [
        (Outcome(exit_code=0), set()),
        (Outcome(exit_code=124, duration_s=1.0), {"timed_out"}),
        (Outcome(exit_code=124, duration_s=0.05), set()),
        (Outcome(exit_code=120), set()),
        (Outcome(exit_code=137, duration_s=1.5), {"timed_out"}),
        (Outcome(exit_code=137, duration_s=0.05), set()),  # tự SIGKILL
        (Outcome(exit_code=137, duration_s=0.05, oom_killed=True), {"oom_killed"}),
        (Outcome(exit_code=137, duration_s=1.5, oom_killed=True), {"oom_killed"}),
        (Outcome(exit_code=0, oom_killed=True), {"oom_killed"}),
        (Outcome(exit_code=153), {"output_truncated"}),
        (Outcome(stdout=[b"x" * (OUTPUT_BYTES + 1)]), {"output_truncated"}),
        (Outcome(stderr=[b"x" * (OUTPUT_BYTES + 1)]), {"output_truncated"}),
        (Outcome(stdout=[b"x" * OUTPUT_BYTES]), set()),
    ],
)
def test_exit_classification(outcome: Outcome, flags: set[str]) -> None:
    result = run_once(FakeDockerClient(outcome))
    names = ("timed_out", "oom_killed", "output_truncated")
    assert {name for name in names if getattr(result, name)} == flags
    assert result.exit_code == outcome.exit_code
    assert result.duration_ms == round(outcome.duration_s * 1000)
    assert len(result.stdout) <= OUTPUT_BYTES and len(result.stderr) <= OUTPUT_BYTES


def test_timeout_is_seen_when_daemon_clock_reads_short(monkeypatch: pytest.MonkeyPatch) -> None:
    """Đo trên Colima: khoảng 1/30 lượt hết giờ có FinishedAt - StartedAt ngắn hơn `wall_s`."""
    client = FakeDockerClient(Outcome(exit_code=124, duration_s=0.922, waited_s=1.1))
    monkeypatch.setattr("runner.docker_sandbox.monotonic", client.monotonic)
    assert run_once(client).timed_out is True


@pytest.mark.parametrize(
    ("daemon_s", "waited_s", "timed_out"),
    [
        (59.792, 59.807, True),  # đo được: 60 s trong VM là 59,8 s trên đồng hồ của máy Mac
        (0.05, 0.4, False),  # chương trình tự thoát 124
        (50.0, 50.3, False),
    ],
)
def test_exit_124_near_the_limit_is_a_timeout(
    monkeypatch: pytest.MonkeyPatch, daemon_s: float, waited_s: float, timed_out: bool
) -> None:
    client = FakeDockerClient(Outcome(exit_code=124, duration_s=daemon_s, waited_s=waited_s))
    monkeypatch.setattr("runner.docker_sandbox.monotonic", client.monotonic)
    assert run_once(client, limits=limits(wall_s=60)).timed_out is timed_out


def test_image_id_comes_from_docker() -> None:
    assert make(FakeDockerClient()).image_id() == f"sha256:{DEFAULT_SANDBOX_IMAGE}"
    client = FakeDockerClient(errors={"images.get": RequestsConnectionError("x")})
    with pytest.raises(SandboxUnavailable):
        make(client).image_id()


def test_missing_image_names_the_pull_command() -> None:
    client = FakeDockerClient(errors={"images.get": ImageNotFound("x")})
    with pytest.raises(SandboxImageMissing, match=f"docker pull {DEFAULT_SANDBOX_IMAGE}"):
        make(client).ping()


@pytest.mark.parametrize(
    "outcome",
    [
        Outcome(stdout=[b"part"], log_error=ChunkedEncodingError("x")),
        Outcome(stdout=[b"part"], log_error=RequestsConnectionError("read timed out")),
        Outcome(stdout=[b"part"], log_tail=log_frame(b"whole")[:-1]),
        Outcome(stdout=[b"part"], log_tail=b"\x01\x00"),
        Outcome(stdout=[b"part"], log_tail=log_frame(b"Error grabbing logs: x", stream=3)),
    ],
    ids=["cut", "stalled", "half-frame", "half-header", "daemon-error"],
)
def test_broken_log_read_is_never_the_full_output(outcome: Outcome) -> None:
    client = FakeDockerClient(outcome)
    with pytest.raises(SandboxUnavailable):
        run_once(client)
    assert client.containers.items == [] and client.volumes.items == []


def test_log_frames_split_anywhere_are_joined(monkeypatch: pytest.MonkeyPatch) -> None:
    raw = log_frame(b"hello ") + log_frame(b"") + log_frame(b"world")
    client = FakeDockerClient(Outcome(stdout=[]))
    monkeypatch.setattr(
        "fake_docker.FakeLogResponse.iter_content",
        lambda self, size: (raw[i : i + 1] for i in range(len(raw))),
    )
    assert run_once(client).stdout == b"hello world"


def test_slow_log_read_has_a_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    client = FakeDockerClient()

    def drip() -> Iterator[bytes]:
        for _ in range(1000):
            client.now += 1
            yield b"x"

    client.outcomes = [Outcome(stdout=drip())]
    monkeypatch.setattr("runner.docker_sandbox.monotonic", client.monotonic)
    with pytest.raises(SandboxUnavailable):
        run_once(client)
    assert client.now < 200


def test_client_proxy_config_never_reaches_a_container(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """docker-py thật, không cần daemon: chặn ngay trước khi gửi cấu hình container."""
    proxy = "http://user:fake-password@proxy.invalid:3128"
    config = {"proxies": {"default": {"httpProxy": proxy, "noProxy": "x"}}}
    (tmp_path / "config.json").write_text(json.dumps(config))
    monkeypatch.setenv("DOCKER_CONFIG", str(tmp_path))
    client = docker.DockerClient(base_url="unix:///nonexistent", version="1.44")
    sent: list[dict] = []

    class Sent(Exception):
        pass

    def capture(config: dict, *args: object, **kwargs: object) -> None:
        sent.append(config)
        raise Sent

    monkeypatch.setattr(client.api, "create_container_from_config", capture)
    sandbox = DockerSandbox(client, image=DEFAULT_SANDBOX_IMAGE, runner_id="me")
    with pytest.raises(Sent):
        sandbox._stage("v", FILES)
    with pytest.raises(Sent):
        sandbox.run_container("v", a_run())
    stager, run = sent
    assert not stager["Env"]
    assert sorted(run["Env"]) == sorted(f"{key}={value}" for key, value in BASE_ENV.items())
