import re
from collections.abc import Iterator, Mapping
from pathlib import Path

import pytest

from app.settings import SettingsError
from runner.archive import ZipLimits
from runner.docker_sandbox import DEFAULT_SANDBOX_IMAGE
from runner.settings import (
    SandboxSettings,
    StaticSettings,
    check_config,
    load_runner_settings,
    load_sandbox_settings,
    load_static_settings,
    zip_limits,
)

ENV_EXAMPLE = Path(__file__).parents[2] / "runner" / ".env.example"
REQUIRED = {"MONGODB_URI": "mongodb://user:secret@host", "MONGODB_DB": "some_db"}


class RecordingEnv(Mapping[str, str]):
    def __init__(self, values: dict[str, str]) -> None:
        self._values = values
        self.asked: set[str] = set()

    def __getitem__(self, name: str) -> str:
        self.asked.add(name)
        return self._values[name]

    def __iter__(self) -> Iterator[str]:
        return iter(self._values)

    def __len__(self) -> int:
        return len(self._values)


def test_missing_variables_are_named_without_values() -> None:
    with pytest.raises(SettingsError) as caught:
        load_runner_settings({"RUNNER_POLL_S": "private-value"})
    message = str(caught.value)
    assert "MONGODB_URI" in message and "MONGODB_DB" in message and "RUNNER_POLL_S" in message
    assert "private-value" not in message


def test_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("runner.settings.socket.gethostname", lambda: "host-1.local")
    settings = load_runner_settings(REQUIRED)
    assert (settings.mongodb_uri, settings.mongodb_db) == tuple(REQUIRED.values())
    assert settings.gridfs_bucket == "documents" and settings.runner_id == "host-1.local"
    assert (settings.lease_s, settings.max_attempts, settings.poll_s) == (120, 3, 2.0)
    assert settings.log_level == "INFO"
    assert settings.sandbox == SandboxSettings(
        image=DEFAULT_SANDBOX_IMAGE,
        compile_timeout_s=60,
        compile_memory_mb=1024,
        compile_tmpfs_mb=256,
        compile_file_size_mb=64,
        run_timeout_s=1.0,
        run_memory_mb=256,
        run_tmpfs_mb=64,
        sanitizer_time_factor=3,
        sanitizer_memory_mb=1024,
        cpus=1.0,
        pids=64,
        output_limit_bytes=1_048_576,
        submit_file_max_bytes=262_144,
        job_timeout_s=600,
        zip_max_bytes=10_485_760,
        zip_max_entries=2000,
        zip_max_uncompressed_bytes=20_971_520,
        staged_max_bytes=67_108_864,
    )


def test_static_settings_defaults_and_errors() -> None:
    expected = StaticSettings(
        image="smartassign-runner-static:m5",
        cppcheck_timeout_s=60,
        cppcheck_memory_mb=512,
        max_findings=50,
        max_functions=200,
        lizard_timeout_s=20.0,
    )
    assert load_static_settings({}) == expected == load_runner_settings(REQUIRED).static
    assert load_static_settings({"STATIC_IMAGE": "", "CPPCHECK_TIMEOUT_S": " "}) == expected
    assert load_static_settings({"STATIC_IMAGE": "local/s4:7"}).image == "local/s4:7"
    for name, value in [
        ("CPPCHECK_TIMEOUT_S", "abc"),
        ("CPPCHECK_MEMORY_MB", "0"),
        ("STATIC_MAX_FINDINGS", "-1"),
        ("STATIC_MAX_FUNCTIONS", "x"),
        ("LIZARD_TIMEOUT_S", "nan"),
        ("STATIC_IMAGE", "local/s4:latest"),
    ]:
        with pytest.raises(SettingsError, match=name):
            load_static_settings({name: value})


@pytest.mark.parametrize("name", ["CPPCHECK_TIMEOUT_S", "LIZARD_TIMEOUT_S"])
def test_lease_must_outlast_the_static_tools(name: str) -> None:
    with pytest.raises(SettingsError) as caught:
        load_runner_settings({**REQUIRED, name: "200"})
    assert "RUNNER_LEASE_S" in str(caught.value) and name in str(caught.value)
    load_runner_settings({**REQUIRED, name: "200", "RUNNER_LEASE_S": "300"})


def test_blank_values_count_as_unset() -> None:
    """Compose truyền `${TÊN:-}` thành chuỗi rỗng."""
    blank = {"SANDBOX_IMAGE": "", "RUNNER_LEASE_S": "  ", "RUNNER_ID": "", "SANDBOX_CPUS": ""}
    assert load_runner_settings({**REQUIRED, **blank}) == load_runner_settings(REQUIRED)


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("SANDBOX_IMAGE", "gcc:14.4.0"),
        ("RUNNER_LEASE_S", "60"),
        ("RUNNER_LEASE_S", "100"),
        ("SANDBOX_COMPILE_TIMEOUT_S", "80"),
        ("SANDBOX_RUN_TIMEOUT_S", "30"),
        ("SANDBOX_PIDS", "0"),
        ("SANDBOX_CPUS", "abc"),
        ("SANDBOX_CPUS", "nan"),
        ("RUNNER_ID", "a b"),
        ("RUNNER_ID", "x" * 65),
    ],
)
def test_bad_value_is_named(name: str, value: str) -> None:
    with pytest.raises(SettingsError, match=name):
        load_runner_settings({**REQUIRED, name: value})


@pytest.mark.parametrize("value", ["1048575", "0", "-1", "abc"])
def test_staged_cap_setting_is_validated(value: str) -> None:
    with pytest.raises(SettingsError, match="SANDBOX_STAGED_MAX_BYTES"):
        load_runner_settings({**REQUIRED, "SANDBOX_STAGED_MAX_BYTES": value})
    settings = load_sandbox_settings({"SANDBOX_STAGED_MAX_BYTES": "1048576"})
    assert check_config(settings).staged_max_bytes == 1_048_576
    assert check_config(load_sandbox_settings({})).staged_max_bytes == 64 * 1_048_576


def test_check_config_limits() -> None:
    config = check_config(load_sandbox_settings({}))
    assert config.sanitizer_limits.wall_s == 3.0
    assert config.sanitizer_limits.memory_mb == 1024
    assert config.sanitizer_time_factor == 3
    assert (config.run_limits.wall_s, config.run_limits.memory_mb) == (1.0, 256)
    assert config.run_limits.output_bytes == 1_048_576
    assert config.run_limits.file_size_bytes == 1_048_577
    assert config.run_limits.tmpfs_mb == 64
    assert (config.compile_limits.wall_s, config.compile_limits.memory_mb) == (60, 1024)
    assert config.compile_limits.file_size_bytes == 64 * 1_048_576
    assert config.compile_limits.tmpfs_mb == 256
    assert config.max_submit_file_bytes == 262_144 and config.job_timeout_s == 600


def test_zip_limits() -> None:
    settings = load_sandbox_settings({"TEST_ZIP_MAX_ENTRIES": "5"})
    assert zip_limits(settings) == ZipLimits(max_entries=5, max_total_bytes=20_971_520)


def test_env_example_lists_every_variable() -> None:
    env = RecordingEnv(REQUIRED)
    load_runner_settings(env)
    lines = [
        line
        for line in ENV_EXAMPLE.read_text("utf-8").splitlines()
        if line and not line.startswith("#")
    ]
    assert all(re.fullmatch(r"[A-Z0-9_]+=", line) for line in lines), "giá trị phải trống"
    names = [line.removesuffix("=") for line in lines]
    # DOCKER_HOST do docker-py đọc
    assert sorted(names) == sorted(env.asked | {"DOCKER_HOST"})
    assert not env.asked & {"AI_SERVICE_TOKEN", "GEMINI_API_KEY", "GROQ_API_KEY"}
