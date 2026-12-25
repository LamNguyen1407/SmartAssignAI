"""Sandbox bằng Docker: mỗi lượt biên dịch hay chạy là một container mới bị khoá (spec mục 12.3).

Đồng bộ (docker-py chặn luồng gọi). Chỉ tạo và xoá container, volume mang nhãn của chính `runner`.
"""

import logging
import math
import tarfile
import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from datetime import datetime
from time import monotonic
from typing import Any, Protocol, Self

import docker
from docker.errors import APIError, DockerException, ImageNotFound
from docker.types import LogConfig, Ulimit
from requests.exceptions import RequestException

from app.logging import error_fields
from runner.sandbox import (
    CASE_ROOT,
    REPORT_PATH,
    WORK_ROOT,
    SandboxLimits,
    SandboxResult,
    SandboxRun,
    SandboxUnavailable,
    Workspace,
    check_run,
    check_workspace_path,
)

DEFAULT_SANDBOX_IMAGE = (
    "gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779"
)
LABEL_SANDBOX = "io.smartassign.sandbox"
LABEL_RUNNER = "io.smartassign.runner"
SANDBOX_USER = "65534:65534"
BASE_ENV: Mapping[str, str] = {
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "LANG": "C.UTF-8",
    "HOME": "/tmp",
    "TMPDIR": "/tmp",
}
ALLOWED_RUN_ENV = frozenset({"ASAN_OPTIONS", "LSAN_OPTIONS", "UBSAN_OPTIONS"})
DOCKER_HOST_HINT = "DOCKER_HOST=unix://$HOME/.colima/default/docker.sock"

# Đối số vị trí, không ghép chuỗi: thư mục, giây, stdin, trần byte, rồi lệnh. Output đi qua tmpfs
# (chịu `ulimit fsize`) để chương trình không ghi thẳng vào log của Docker.
_WRAPPER = (
    'cd "$1" || exit 120; t=$2; in=$3; lim=$4; shift 4; '
    "{run}; rc=$?; "
    'head -c "$lim" /tmp/.out; {report} >&2; exit $rc'
)
WRAPPER = _WRAPPER.format(
    run='timeout -k 1 "$t" "$@" <"$in" >/tmp/.out 2>/tmp/.err', report='head -c "$lim" /tmp/.err'
)
# `sh` in pid của mình rồi `exec` chương trình, nên đó là pid của chương trình. Báo cáo của chính nó
# đứng đầu và nguyên văn; ở báo cáo của tiến trình khác, dòng thống kê lúc thoát bị đổi đầu dòng để
# một tiến trình con kết thúc bình thường không làm chứng thay cho chương trình. `-type f`: đọc
# FIFO thì treo.
_FIND_REPORTS = "find /tmp/ -maxdepth 1 -type f"
REPORT_WRAPPER = _WRAPPER.format(
    run=(
        """{ pid=$(timeout -k 1 "$t" sh -c 'echo $$; exec "$@" >/tmp/.out' sbx "$@" <"$in"); } """
        "2>/dev/null"
    ),
    report=(
        f'{{ own="{REPORT_PATH}.${{pid%%[!0-9]*}}"; '
        f'{_FIND_REPORTS} -path "$own" -exec cat {{}} +; '
        f'{_FIND_REPORTS} -path "{REPORT_PATH}.*" ! -path "$own" '
        '-exec sed "s/^AddressSanitizer exit stats:/child &/" {} +; } 2>/dev/null | head -c "$lim"'
    ),
)
# Mã thoát của `timeout`: hết giờ, và phải KILL (128 + 9):
# https://www.gnu.org/software/coreutils/manual/html_node/timeout-invocation.html
_EXIT_TIMEOUT = 124
_EXIT_KILLED = 137
# Hạn tính bằng đồng hồ của VM, còn `runner` có thể đo bằng đồng hồ của máy ngoài: đo được 59,8 s cho
# hạn 60 s. Phần lệch cho phép phải nhỏ hơn 1 để chương trình tự thoát 124 sớm không bị coi là hết giờ.
_TIMEOUT_CLOCK_MARGIN = 0.95
# 128 + SIGXFSZ: ghi file vượt `ulimit fsize`.
_EXIT_FILE_SIZE = 153

# Trần log Docker theo trần output: output hợp lệ xấu nhất (hai luồng toàn dòng rỗng, 71 byte JSON
# mỗi dòng) chiếm khoảng 142 byte log cho mỗi byte. Trần này chặn chương trình ghi thẳng vào
# `/proc/1/fd/1`.
_LOG_BYTES_PER_OUTPUT_BYTE = 160
_MIB = 1_048_576

# Đọc log: im lặng tối đa bao lâu, và cả hai luồng tối đa bao lâu (đo được khoảng 5 s cho output
# xấu nhất 1 MiB mỗi luồng).
_LOG_STALL_S = 10
_LOG_TOTAL_S = 30
# Khung log: loại luồng, ba byte 0, độ dài 4 byte big-endian
# (https://docs.docker.com/reference/api/engine/version/v1.47/#tag/Container/operation/ContainerAttach);
# loại 3 (`Systemerr` trong `stdcopy` của moby) là lỗi của chính daemon (chưa kiểm chứng trên Docker
# thật).
_FRAME_HEADER_BYTES = 8
_FRAME_DAEMON_ERROR = 3

# docker-py chỉ đổi lỗi mã HTTP; lỗi kết nối tới daemon đi ra nguyên là lỗi của `requests`.
_DOCKER_ERRORS = (DockerException, RequestException)

logger = logging.getLogger("ai.runner.sandbox")


class SandboxImageMissing(SandboxUnavailable):
    """`runner` không tự kéo image (B5); người vận hành kéo một lần."""


class _Removable(Protocol):
    def remove(self, *, force: bool) -> None: ...


@contextmanager
def _docker_call(action: str) -> Iterator[None]:
    try:
        yield
    except _DOCKER_ERRORS as exc:
        raise SandboxUnavailable(f"Docker lỗi khi {action}: {type(exc).__name__}") from exc


@contextmanager
def _removing(resource: _Removable, action: str) -> Iterator[None]:
    """Luôn xoá `resource`; lỗi lúc xoá không đè exception đang ném."""
    try:
        yield
    except BaseException:
        try:
            resource.remove(force=True)
        except _DOCKER_ERRORS as exc:
            logger.warning(
                "sandbox_remove_failed",
                extra={"fields": {"action": action, **error_fields(exc)}},
            )
        raise
    with _docker_call(action):
        resource.remove(force=True)


class DockerSandbox:
    def __init__(
        self,
        client: docker.DockerClient,
        *,
        image: str,
        runner_id: str,
        backstop_s: float = 10.0,
    ) -> None:
        self.image = image
        self._client = client
        self._runner_id = runner_id
        self._backstop_s = backstop_s
        self._labels = {LABEL_SANDBOX: "1", LABEL_RUNNER: runner_id}

    @classmethod
    def from_env(cls, *, image: str, runner_id: str, timeout_s: int = 60) -> Self:
        try:
            client = docker.from_env(timeout=timeout_s)
        except _DOCKER_ERRORS as exc:
            raise SandboxUnavailable(
                f"không gọi được Docker ({type(exc).__name__}); trên máy dev đặt {DOCKER_HOST_HINT}"
            ) from exc
        return cls(client, image=image, runner_id=runner_id)

    def ping(self) -> None:
        with _docker_call("ping"):
            self._client.ping()
        with _docker_call("tìm image"):
            try:
                self._client.images.get(self.image)
            except ImageNotFound as exc:
                raise SandboxImageMissing(f"thiếu image: docker pull {self.image}") from exc

    def image_id(self) -> str:
        """Tag trỏ sang image khác được, id thì không."""
        with _docker_call("tìm image"):
            return self._client.images.get(self.image).id

    @contextmanager
    def workspace(self, files: Mapping[str, bytes]) -> Iterator[Workspace]:
        for path in files:
            check_workspace_path(path)
        # Tên volume hiện trong /proc/self/mountinfo của sandbox: không mang gì của `runner`.
        name = f"sbx-{uuid.uuid4().hex[:12]}"
        with _docker_call("tạo volume"):
            volume = self._client.volumes.create(name, labels=self._labels)
        with _removing(volume, "xoá volume"):
            self._stage(name, files)
            yield _DockerWorkspace(self, name, files)

    def cleanup_leftovers(self) -> int:
        """Xoá container, volume mà lần chạy trước của chính `runner` này để lại."""
        filters = {"label": [f"{LABEL_RUNNER}={self._runner_id}"]}
        with _docker_call("dọn đồ cũ"):
            containers = self._client.containers.list(all=True, filters=filters)
            for container in containers:
                container.remove(force=True)
            volumes = self._client.volumes.list(filters=filters)
            for volume in volumes:
                volume.remove(force=True)
        return len(containers) + len(volumes)

    def _stage(self, volume: str, files: Mapping[str, bytes]) -> None:
        """Nạp file qua một container không bao giờ start."""
        with _docker_call("tạo container nạp file"):
            stager = self._client.containers.create(
                self.image,
                ["true"],
                network_mode="none",
                volumes={volume: {"bind": WORK_ROOT, "mode": "rw"}},
                labels=self._labels,
                use_config_proxy=False,
            )
        with _removing(stager, "xoá container nạp file"), _docker_call("nạp file"):
            if not stager.put_archive(WORK_ROOT, _tar(files)):
                raise SandboxUnavailable("Docker không nhận file của workspace")

    def run_container(
        self, volume: str, run: SandboxRun, *, inputs_volume: str | None = None
    ) -> SandboxResult:
        limits = run.limits
        volumes = {volume: {"bind": WORK_ROOT, "mode": "rw" if run.writable else "ro"}}
        root = WORK_ROOT
        if inputs_volume is not None:
            volumes[inputs_volume] = {"bind": CASE_ROOT, "mode": "ro"}
            root = CASE_ROOT
        stdin = "/dev/null" if run.stdin is None else f"{root}/{run.stdin}"
        with _docker_call("tạo container"):
            container = self._client.containers.create(
                self.image,
                [
                    *("/bin/sh", "-c", REPORT_WRAPPER if run.report_only else WRAPPER, "sbx"),
                    *(f"{root}/{run.cwd}", str(limits.wall_s), stdin),
                    str(limits.output_bytes + 1),
                    *run.argv,
                ],
                environment={**BASE_ENV, **run.env},
                volumes=volumes,
                working_dir=WORK_ROOT,
                labels=self._labels,
                # mặc định docker-py chép `proxies` (kèm mật khẩu) của ~/.docker/config.json vào đây
                use_config_proxy=False,
                **_lockdown(limits),
            )
        with _removing(container, "xoá container"), _docker_call("chạy container"):
            started = monotonic()
            container.start()
            killed = _wait(container, limits.wall_s + self._backstop_s)
            waited_s = monotonic() - started
            container.reload()
            return _result(
                container,
                self._read_logs(container, limits),
                limits,
                killed=killed,
                waited_s=waited_s,
            )

    def _read_logs(self, container: Any, limits: SandboxLimits) -> tuple[bytes, bytes]:
        deadline = monotonic() + _LOG_TOTAL_S
        cap = limits.output_bytes + 1
        stdout = _read_log(self._client.api, container.id, cap, deadline, stdout=True)
        return stdout, _read_log(self._client.api, container.id, cap, deadline, stdout=False)


class _DockerWorkspace:
    def __init__(self, sandbox: DockerSandbox, volume: str, files: Mapping[str, bytes]) -> None:
        self._sandbox = sandbox
        self._volume = volume
        self._files = frozenset(files)

    def run(self, run: SandboxRun) -> SandboxResult:
        # Kiểm trước khi tạo container: sau đó mã 120 của wrapper chỉ còn là của chương trình.
        inputs = self if run.inputs is None else run.inputs
        assert isinstance(inputs, _DockerWorkspace)
        check_run(run, inputs._files)
        if unknown := sorted(run.env.keys() - ALLOWED_RUN_ENV):
            raise ValueError(f"biến môi trường không được vào sandbox: {', '.join(unknown)}")
        inputs_volume = None if run.inputs is None else inputs._volume
        return self._sandbox.run_container(self._volume, run, inputs_volume=inputs_volume)


def _lockdown(limits: SandboxLimits) -> dict[str, Any]:
    memory = f"{limits.memory_mb}m"
    log_mib = math.ceil(limits.output_bytes * _LOG_BYTES_PER_OUTPUT_BYTE / _MIB)
    return {
        "network_mode": "none",
        "ipc_mode": "none",  # không có /dev/shm
        "read_only": True,
        "tmpfs": {"/tmp": f"rw,nosuid,nodev,noexec,size={limits.tmpfs_mb}m,mode=1777"},
        "cap_drop": ["ALL"],
        "security_opt": ["no-new-privileges"],
        "user": SANDBOX_USER,
        "init": True,
        "pids_limit": limits.pids,
        "mem_limit": memory,
        "memswap_limit": memory,  # bằng `mem_limit`: không có swap
        "nano_cpus": int(limits.cpus * 1e9),
        "ulimits": [
            Ulimit(name="fsize", soft=limits.file_size_bytes, hard=limits.file_size_bytes),
            Ulimit(name="core", soft=0, hard=0),
            # /dev/mqueue vẫn được mount khi `ipc_mode` là none; hạn 0 thì không tạo được hàng đợi
            Ulimit(name="msgqueue", soft=0, hard=0),
        ],
        "log_config": LogConfig(
            type="json-file", config={"max-size": f"{log_mib}m", "max-file": "1"}
        ),
    }


def _directories(files: Mapping[str, bytes]) -> frozenset[str]:
    found: set[str] = set()
    for path in files:
        parts = path.split("/")[:-1]
        found.update("/".join(parts[: depth + 1]) for depth in range(len(parts)))
    return frozenset(found)


def _tar(files: Mapping[str, bytes]) -> Iterator[bytes]:
    """Sinh dần: file khung lặp lại ở mỗi thư mục build nên cả tar có thể lớn hơn RAM của `runner`.

    Không sinh mẩu rỗng (HTTP chunked coi đó là hết thân).
    """
    for directory in sorted(_directories(files)):
        info = tarfile.TarInfo(directory)
        info.type = tarfile.DIRTYPE
        info.mode = 0o777  # trình biên dịch chạy bằng user 65534 phải ghi được
        yield info.tobuf()
    for path, data in files.items():
        info = tarfile.TarInfo(path)
        info.size = len(data)
        info.mode = 0o644
        yield info.tobuf()
        if data:
            yield data
        if rest := len(data) % tarfile.BLOCKSIZE:
            yield bytes(tarfile.BLOCKSIZE - rest)
    yield bytes(2 * tarfile.BLOCKSIZE)


def _wait(container: Any, timeout_s: float) -> bool:
    """Chờ container dừng; `True` khi phải giết vì quá hạn chờ ngoài.

    Loại exception của `wait` không cho biết là hết giờ hay daemon chết, nên hỏi lại bằng `kill`.
    """
    try:
        container.wait(timeout=timeout_s)
    except _DOCKER_ERRORS:
        try:
            container.kill()
        except APIError as exc:
            if exc.status_code == 409:  # đã dừng trước khi kịp giết
                return False
            raise
        return True
    return False


def _result(
    container: Any,
    logs: tuple[bytes, bytes],
    limits: SandboxLimits,
    *,
    killed: bool,
    waited_s: float,
) -> SandboxResult:
    state = container.attrs["State"]
    exit_code = state["ExitCode"]
    started, finished = (datetime.fromisoformat(state[key]) for key in ("StartedAt", "FinishedAt"))
    duration_ms = max(0, round((finished - started).total_seconds() * 1000))
    stdout, stderr = logs
    # Mã 124 và 137 cũng có thể do chương trình tự trả, nên phải kèm thời gian đã gần hết hạn. Giờ của
    # daemon có lúc ngắn hơn thật (đo được 0,92 s cho `timeout 1`) nên lấy số lớn hơn trong hai số đo.
    # Chương trình tự trả hai mã đó sát hạn thì bị ghi là hết giờ; nó không đạt trong cả hai cách đọc
    # vì `exit_code` của test không quá 119 (C6).
    timed_out = killed or (
        exit_code in (_EXIT_TIMEOUT, _EXIT_KILLED)
        and not state["OOMKilled"]
        and max(duration_ms / 1000, waited_s) >= limits.wall_s * _TIMEOUT_CLOCK_MARGIN
    )
    return SandboxResult(
        exit_code=exit_code,
        stdout=stdout[: limits.output_bytes],
        stderr=stderr[: limits.output_bytes],
        timed_out=timed_out,
        oom_killed=state["OOMKilled"],
        output_truncated=max(len(stdout), len(stderr)) > limits.output_bytes
        or exit_code == _EXIT_FILE_SIZE,
        duration_ms=duration_ms,
    )


def _read_log(
    api: docker.APIClient, container_id: str, cap: int, deadline: float, *, stdout: bool
) -> bytes:
    """Đọc theo dòng chảy và dừng ở `cap` byte: log có thể lớn hơn RAM của `runner`.

    Không dùng `container.logs(stream=True)`: docker-py 7.2.0 biến kết nối đứt thành hết log
    (`types/daemon.py`, `CancellableStream`) và bỏ hạn chờ của socket (`api/client.py`). Ở đây log
    đứt là lỗi của `requests`, nên không bao giờ bị coi là toàn bộ output.
    """
    url = f"{api.base_url}/v{api.api_version}/containers/{container_id}/logs"
    params = {"stdout": int(stdout), "stderr": int(not stdout), "follow": 0}
    data, buffer = bytearray(), bytearray()
    with api.get(url, params=params, stream=True, timeout=_LOG_STALL_S) as response:
        response.raise_for_status()
        for piece in response.iter_content(65_536):
            if monotonic() > deadline:
                raise SandboxUnavailable("đọc log của container quá hạn")
            buffer += piece
            _take_frames(buffer, data)
            if len(data) >= cap:
                return bytes(data[:cap])
    if buffer:
        raise SandboxUnavailable("log của container bị đứt giữa chừng")
    return bytes(data)


def _take_frames(buffer: bytearray, data: bytearray) -> None:
    """Chuyển các khung đã đủ từ `buffer` sang `data`, để lại phần dở."""
    start = 0
    while len(buffer) >= (body := start + _FRAME_HEADER_BYTES):
        end = body + int.from_bytes(buffer[body - 4 : body])
        if len(buffer) < end:
            break
        if buffer[start] == _FRAME_DAEMON_ERROR:
            raise SandboxUnavailable("daemon lỗi khi đọc log của container")
        data += buffer[body:end]
        start = end
    del buffer[:start]
