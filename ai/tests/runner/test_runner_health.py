import json

import pytest
from docker.errors import DockerException, ImageNotFound
from fake_docker import FakeDockerClient

from runner.docker_sandbox import DEFAULT_SANDBOX_IMAGE, DockerSandbox
from runner.health import check_health
from runner.sandbox import SandboxUnavailable
from runner.settings import load_runner_settings
from runner.worker import main

SECRET_URI = "mongodb://user:pw@host"
SETTINGS = load_runner_settings({"MONGODB_URI": SECRET_URI, "MONGODB_DB": "x"})


class FakeMongo:
    error: Exception | None = None

    def __init__(self, uri: str, **options: object) -> None:
        self.admin = self

    async def command(self, name: str) -> dict:
        assert name == "ping"
        if self.error:
            raise self.error
        return {"ok": 1}

    async def close(self) -> None:
        pass


class BrokenMongo(FakeMongo):
    error = ConnectionError(f"không nối được {SECRET_URI}")


def factory(**errors: Exception):
    def build(*, image: str, runner_id: str, timeout_s: int) -> DockerSandbox:
        client = FakeDockerClient(errors={k.replace("_", "."): v for k, v in errors.items()})
        return DockerSandbox(client, image=image, runner_id=runner_id)

    return build


def test_all_ok() -> None:
    report = check_health(SETTINGS, docker_factory=factory(), mongo_factory=FakeMongo)
    assert report == {
        "status": "ok",
        "mongo": "ok",
        "docker": "ok",
        "image": "ok",
        "staticImage": "ok",
    }


def test_docker_error_names_docker_host() -> None:
    docker_factory = factory(ping=DockerException("chi tiết riêng"))
    report = check_health(SETTINGS, docker_factory=docker_factory, mongo_factory=FakeMongo)
    assert report["status"] == "error" and report["mongo"] == "ok"
    assert report["docker"].startswith("DockerException") and "DOCKER_HOST" in report["docker"]
    assert "chi tiết riêng" not in json.dumps(report, ensure_ascii=False)
    assert report["image"] == report["staticImage"] == "unknown"


def test_unreachable_docker_at_connect() -> None:
    def refuse(**_: object) -> DockerSandbox:
        raise SandboxUnavailable("x") from DockerException("y")

    report = check_health(SETTINGS, docker_factory=refuse, mongo_factory=FakeMongo)
    assert report["status"] == "error" and "DOCKER_HOST" in report["docker"]


def test_missing_image_shows_pull_command() -> None:
    docker_factory = factory(images_get=ImageNotFound("x"))
    report = check_health(SETTINGS, docker_factory=docker_factory, mongo_factory=FakeMongo)
    assert report["status"] == "error" and report["docker"] == "ok"
    assert report["image"] == f"missing: docker pull {DEFAULT_SANDBOX_IMAGE}"


def test_health_reports_static_image() -> None:
    """Thiếu image S4 chỉ mất phần cppcheck: `runner` vẫn khoẻ và vẫn nhận job (D56)."""

    def without_static(*, image: str, **options: object) -> DockerSandbox:
        missing = {"images_get": ImageNotFound("x")} if image == SETTINGS.static.image else {}
        return factory(**missing)(image=image, **options)

    report = check_health(SETTINGS, docker_factory=without_static, mongo_factory=FakeMongo)
    assert report["status"] == "ok" and report["image"] == "ok"
    assert report["staticImage"] == (
        "missing: docker build -t smartassign-runner-static:m5 "
        "-f ai/runner/static.Dockerfile ai/runner"
    )


def test_mongo_error_never_shows_the_uri() -> None:
    report = check_health(SETTINGS, docker_factory=factory(), mongo_factory=BrokenMongo)
    assert report["status"] == "error" and report["mongo"] == "ConnectionError"
    text = json.dumps(report)
    assert "mongodb://" not in text and "pw" not in text


def test_health_command_exit_code(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("MONGODB_URI", "mongodb://user:pw@127.0.0.1:1")
    monkeypatch.setenv("MONGODB_DB", "x")
    monkeypatch.setenv("DOCKER_HOST", "unix:///nonexistent")
    assert main(["health"]) == 1
    output = capsys.readouterr()
    report = json.loads(output.out)
    assert report["status"] == "error" and report["mongo"] != "ok"
    assert "DOCKER_HOST" in report["docker"]
    assert "pw@" not in output.out + output.err


@pytest.mark.parametrize("command", [[], ["health"]])
def test_bad_settings_exit_code(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], command: list[str]
) -> None:
    monkeypatch.delenv("MONGODB_URI", raising=False)
    monkeypatch.setenv("MONGODB_DB", "x")
    assert main(command) == 1
    assert "MONGODB_URI" in capsys.readouterr().err


def test_run_without_docker_exits_with_the_hint(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setenv("MONGODB_URI", "mongodb://127.0.0.1:1")
    monkeypatch.setenv("MONGODB_DB", "x")
    monkeypatch.setenv("DOCKER_HOST", "unix:///nonexistent")
    assert main([]) == 1
    [record] = [r for r in caplog.records if r.getMessage() == "runner_start_failed"]
    assert "DOCKER_HOST" in record.fields["reason"]
