"""Cấu hình riêng của `runner` (D13): không đọc token dịch vụ hay key LLM."""

import math
import os
import re
import socket
from collections.abc import Callable, Mapping
from dataclasses import dataclass

from app.settings import SettingsError
from runner.archive import ZipLimits
from runner.docker_sandbox import DEFAULT_SANDBOX_IMAGE
from runner.pipeline import CheckConfig
from runner.sandbox import SandboxLimits

_MIB = 1_048_576
_RUNNER_ID = re.compile(r"[A-Za-z0-9._-]{1,64}")
# Giữa hai lần gia hạn lease có một container: hạn chờ ngoài của sandbox cộng công của Docker.
_BACKSTOP_S = 10
_DOCKER_OVERHEAD_S = 30


@dataclass(frozen=True)
class SandboxSettings:
    image: str = DEFAULT_SANDBOX_IMAGE
    compile_timeout_s: float = 60
    compile_memory_mb: int = 1024
    compile_tmpfs_mb: int = 256
    # mỗi bản dựng giữ hai chương trình trong volume tới hết lượt; file lớn nhất đo được: bài mẫu
    # 0,5 MiB, bài dùng rất nhiều STL với `-g` và ASan 17 MiB (file `.s` tạm)
    compile_file_size_mb: int = 32
    run_timeout_s: float = 1.0
    run_memory_mb: int = 256
    run_tmpfs_mb: int = 64
    sanitizer_time_factor: int = 3
    sanitizer_memory_mb: int = 1024
    cpus: float = 1.0
    pids: int = 64
    output_limit_bytes: int = 1_048_576
    submit_file_max_bytes: int = 262_144
    job_timeout_s: float = 600
    zip_max_bytes: int = 10_485_760
    zip_max_entries: int = 2000
    zip_max_uncompressed_bytes: int = 20_971_520
    staged_max_bytes: int = 67_108_864


@dataclass(frozen=True)
class StaticSettings:
    """Bước S4. Image build tại máy nên không có digest; bản ghim nằm ở `static.Dockerfile`."""

    image: str = "smartassign-runner-static:m5"
    cppcheck_timeout_s: float = 60
    cppcheck_memory_mb: int = 512
    max_findings: int = 50
    max_functions: int = 200
    lizard_timeout_s: float = 20.0


@dataclass(frozen=True)
class RunnerSettings:
    mongodb_uri: str
    mongodb_db: str
    runner_id: str
    sandbox: SandboxSettings
    static: StaticSettings
    gridfs_bucket: str = "documents"
    lease_s: int = 120
    max_attempts: int = 3
    poll_s: float = 2.0
    log_level: str = "INFO"


class _Reader:
    """Đọc biến và gom lỗi; message chỉ có tên biến. Biến rỗng coi như không đặt."""

    def __init__(self, env: Mapping[str, str] | None) -> None:
        self._env = os.environ if env is None else env
        self.problems: list[str] = []

    def text(self, name: str) -> str | None:
        return (self._env.get(name) or "").strip() or None

    def required(self, name: str) -> str:
        value = self.text(name)
        if value is None:
            self.problems.append(f"{name} (thiếu)")
        return value or ""

    def number[T: (int, float)](self, name: str, default: T, cast: Callable[[str], T]) -> T:
        value = self.text(name)
        if value is None:
            return default
        try:
            parsed = cast(value)
        except ValueError:
            self.problems.append(f"{name} (không phải số)")
            return default
        if not (math.isfinite(parsed) and parsed > 0):
            self.problems.append(f"{name} (phải > 0)")
            return default
        return parsed

    def finish(self) -> None:
        if self.problems:
            raise SettingsError("Cấu hình sai: " + "; ".join(self.problems))


def _read_sandbox(env: _Reader) -> SandboxSettings:
    base = SandboxSettings()
    image = env.text("SANDBOX_IMAGE") or base.image
    if "@sha256:" not in image:
        env.problems.append("SANDBOX_IMAGE (phải ghim bằng @sha256:)")
    staged_max_bytes = env.number("SANDBOX_STAGED_MAX_BYTES", base.staged_max_bytes, int)
    if staged_max_bytes < _MIB:
        env.problems.append(f"SANDBOX_STAGED_MAX_BYTES (phải ≥ {_MIB})")
    return SandboxSettings(
        image=image,
        compile_timeout_s=env.number("SANDBOX_COMPILE_TIMEOUT_S", base.compile_timeout_s, float),
        compile_memory_mb=env.number("SANDBOX_COMPILE_MEMORY_MB", base.compile_memory_mb, int),
        compile_tmpfs_mb=env.number("SANDBOX_COMPILE_TMPFS_MB", base.compile_tmpfs_mb, int),
        compile_file_size_mb=env.number(
            "SANDBOX_COMPILE_FILE_SIZE_MB", base.compile_file_size_mb, int
        ),
        run_timeout_s=env.number("SANDBOX_RUN_TIMEOUT_S", base.run_timeout_s, float),
        run_memory_mb=env.number("SANDBOX_RUN_MEMORY_MB", base.run_memory_mb, int),
        run_tmpfs_mb=env.number("SANDBOX_RUN_TMPFS_MB", base.run_tmpfs_mb, int),
        sanitizer_time_factor=env.number(
            "SANDBOX_SANITIZER_TIME_FACTOR", base.sanitizer_time_factor, int
        ),
        sanitizer_memory_mb=env.number(
            "SANDBOX_SANITIZER_MEMORY_MB", base.sanitizer_memory_mb, int
        ),
        cpus=env.number("SANDBOX_CPUS", base.cpus, float),
        pids=env.number("SANDBOX_PIDS", base.pids, int),
        output_limit_bytes=env.number("SANDBOX_OUTPUT_LIMIT_BYTES", base.output_limit_bytes, int),
        submit_file_max_bytes=env.number("SUBMIT_FILE_MAX_BYTES", base.submit_file_max_bytes, int),
        job_timeout_s=env.number("SANDBOX_JOB_TIMEOUT_S", base.job_timeout_s, float),
        zip_max_bytes=env.number("TEST_ZIP_MAX_BYTES", base.zip_max_bytes, int),
        zip_max_entries=env.number("TEST_ZIP_MAX_ENTRIES", base.zip_max_entries, int),
        zip_max_uncompressed_bytes=env.number(
            "TEST_ZIP_MAX_UNCOMPRESSED_BYTES", base.zip_max_uncompressed_bytes, int
        ),
        staged_max_bytes=staged_max_bytes,
    )


def load_sandbox_settings(env: Mapping[str, str] | None = None) -> SandboxSettings:
    reader = _Reader(env)
    settings = _read_sandbox(reader)
    reader.finish()
    return settings


def _read_static(env: _Reader) -> StaticSettings:
    base = StaticSettings()
    image = env.text("STATIC_IMAGE") or base.image
    if image.endswith(":latest"):
        env.problems.append("STATIC_IMAGE (không dùng :latest)")
    return StaticSettings(
        image=image,
        cppcheck_timeout_s=env.number("CPPCHECK_TIMEOUT_S", base.cppcheck_timeout_s, float),
        cppcheck_memory_mb=env.number("CPPCHECK_MEMORY_MB", base.cppcheck_memory_mb, int),
        max_findings=env.number("STATIC_MAX_FINDINGS", base.max_findings, int),
        max_functions=env.number("STATIC_MAX_FUNCTIONS", base.max_functions, int),
        lizard_timeout_s=env.number("LIZARD_TIMEOUT_S", base.lizard_timeout_s, float),
    )


def load_static_settings(env: Mapping[str, str] | None = None) -> StaticSettings:
    reader = _Reader(env)
    settings = _read_static(reader)
    reader.finish()
    return settings


def load_runner_settings(env: Mapping[str, str] | None = None) -> RunnerSettings:
    reader = _Reader(env)
    uri, db = reader.required("MONGODB_URI"), reader.required("MONGODB_DB")
    sandbox = _read_sandbox(reader)
    static = _read_static(reader)
    runner_id = reader.text("RUNNER_ID") or socket.gethostname()
    if not _RUNNER_ID.fullmatch(runner_id):
        reader.problems.append("RUNNER_ID (1 đến 64 ký tự chữ, số, . _ -)")
    lease = reader.number("RUNNER_LEASE_S", 120, int)
    longest_run = max(
        sandbox.compile_timeout_s,
        sandbox.run_timeout_s * sandbox.sanitizer_time_factor,
        static.cppcheck_timeout_s,
        static.lizard_timeout_s,
    )
    if lease <= longest_run + _BACKSTOP_S + _DOCKER_OVERHEAD_S:
        reader.problems.append(
            "RUNNER_LEASE_S (phải lớn hơn max(SANDBOX_COMPILE_TIMEOUT_S, SANDBOX_RUN_TIMEOUT_S "
            "× SANDBOX_SANITIZER_TIME_FACTOR, CPPCHECK_TIMEOUT_S, LIZARD_TIMEOUT_S) "
            f"+ {_BACKSTOP_S + _DOCKER_OVERHEAD_S} giây)"
        )
    settings = RunnerSettings(
        mongodb_uri=uri,
        mongodb_db=db,
        runner_id=runner_id,
        sandbox=sandbox,
        static=static,
        gridfs_bucket=reader.text("GRIDFS_BUCKET") or "documents",
        lease_s=lease,
        max_attempts=reader.number("RUNNER_MAX_ATTEMPTS", 3, int),
        poll_s=reader.number("RUNNER_POLL_S", 2.0, float),
        log_level=(reader.text("LOG_LEVEL") or "INFO").upper(),
    )
    reader.finish()
    return settings


def check_config(s: SandboxSettings) -> CheckConfig:
    def limits(wall_s: float, memory_mb: int, tmpfs_mb: int, file_size_bytes: int) -> SandboxLimits:
        return SandboxLimits(
            wall_s=wall_s,
            memory_mb=memory_mb,
            cpus=s.cpus,
            pids=s.pids,
            output_bytes=s.output_limit_bytes,
            file_size_bytes=file_size_bytes,
            tmpfs_mb=tmpfs_mb,
        )

    # Hơn trần đúng một byte để thấy được output bị vượt.
    run_file_size = s.output_limit_bytes + 1
    return CheckConfig(
        compile_limits=limits(
            s.compile_timeout_s,
            s.compile_memory_mb,
            s.compile_tmpfs_mb,
            s.compile_file_size_mb * _MIB,
        ),
        run_limits=limits(s.run_timeout_s, s.run_memory_mb, s.run_tmpfs_mb, run_file_size),
        sanitizer_limits=limits(
            s.run_timeout_s * s.sanitizer_time_factor,
            s.sanitizer_memory_mb,
            s.run_tmpfs_mb,
            run_file_size,
        ),
        max_submit_file_bytes=s.submit_file_max_bytes,
        sanitizer_time_factor=s.sanitizer_time_factor,
        job_timeout_s=s.job_timeout_s,
        staged_max_bytes=s.staged_max_bytes,
    )


def zip_limits(s: SandboxSettings) -> ZipLimits:
    return ZipLimits(max_entries=s.zip_max_entries, max_total_bytes=s.zip_max_uncompressed_bytes)
