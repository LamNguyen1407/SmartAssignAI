import asyncio
import contextlib
import os
import uuid
from collections.abc import AsyncIterator, Iterator
from dataclasses import replace
from datetime import UTC
from typing import TYPE_CHECKING

import pytest
from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase

from app.settings import Settings, load_settings
from pipelines.llm.types import Usage

if TYPE_CHECKING:
    from runner.docker_sandbox import DockerSandbox

BASE_ENV = {
    "AI_SERVICE_TOKEN": "t" * 40,
    "MONGODB_URI": "mongodb://127.0.0.1:27017/?directConnection=true",
    "MONGODB_DB": "unused",
    "LLM_PROVIDER": "fake",
}


def make_settings(**overrides: object) -> Settings:
    return replace(load_settings(BASE_ENV), **overrides)


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


class _RecordingHandle:
    trace_id = "trace-test-1"

    def __init__(self, trace: dict) -> None:
        self._trace = trace

    @contextlib.contextmanager
    def span(self, name: str) -> Iterator[None]:
        self._trace["spans"].append(name)
        yield

    def generation(self, name: str, model: str, usage: Usage) -> None:
        self._trace["generations"].append((name, model, usage))

    def event(self, name: str, metadata: dict[str, object]) -> None:
        self._trace["events"].append((name, metadata))


class RecordingTracer:
    """Bản giả ở biên Langfuse, cùng giao diện `Tracer`."""

    def __init__(self) -> None:
        self.traces: list[dict] = []

    @contextlib.contextmanager
    def answer_trace(self, request_id: str, user_ref: str) -> Iterator[_RecordingHandle]:
        trace: dict = {
            "request_id": request_id,
            "user_ref": user_ref,
            "spans": [],
            "generations": [],
            "events": [],
        }
        self.traces.append(trace)
        yield _RecordingHandle(trace)

    def flush(self) -> None:
        return None


@pytest.fixture
def recording_tracer() -> RecordingTracer:
    return RecordingTracer()


def _required() -> bool:
    return os.environ.get("REQUIRE_MONGO_TESTS") == "1"


@pytest.fixture(scope="session")
def mongo_uri() -> str:
    uri = os.environ.get("MONGODB_TEST_URI", "").strip()
    if not uri:
        if _required():
            pytest.fail("MONGODB_TEST_URI chưa đặt mà REQUIRE_MONGO_TESTS=1")
        pytest.skip("MONGODB_TEST_URI chưa đặt")

    async def ping() -> None:
        client = AsyncMongoClient(uri, serverSelectionTimeoutMS=500)
        try:
            await client.admin.command("ping")
        finally:
            await client.close()

    try:
        asyncio.run(ping())
    except Exception:  # noqa: BLE001
        pytest.fail("MONGODB_TEST_URI không kết nối được tới MongoDB")
    return uri


@pytest.fixture
async def db(mongo_uri: str) -> AsyncIterator[AsyncDatabase]:
    client = AsyncMongoClient(mongo_uri, tz_aware=True, tzinfo=UTC)
    database = client[f"t_{uuid.uuid4().hex[:12]}"]
    try:
        yield database
    finally:
        await client.drop_database(database.name)
        await client.close()


@pytest.fixture(scope="session")
def live_sandbox() -> Iterator["DockerSandbox"]:
    # import ở đây để bản chép conftest của test khác không kéo docker-py vào
    import docker

    from runner.docker_sandbox import DEFAULT_SANDBOX_IMAGE, LABEL_RUNNER, DockerSandbox
    from runner.sandbox import SandboxUnavailable

    runner_id = "pytest-" + uuid.uuid4().hex[:8]
    image = os.environ.get("SANDBOX_IMAGE") or DEFAULT_SANDBOX_IMAGE
    try:
        sandbox = DockerSandbox.from_env(image=image, runner_id=runner_id)
        sandbox.ping()
    except SandboxUnavailable as exc:
        if os.environ.get("REQUIRE_SANDBOX_TESTS") == "1":
            pytest.fail(f"REQUIRE_SANDBOX_TESTS=1 nhưng {exc}")
        pytest.skip(str(exc))
    yield sandbox
    leftovers = sandbox.cleanup_leftovers()
    client = docker.from_env()
    try:
        filters = {"label": [f"{LABEL_RUNNER}={runner_id}"]}
        assert client.containers.list(all=True, filters=filters) == []
        assert client.volumes.list(filters=filters) == []
    finally:
        client.close()
    assert leftovers == 0, "sandbox để sót container hoặc volume"


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if os.environ.get("RUN_SANDBOX_TESTS") != "1":
        no_sandbox = pytest.mark.skip(reason="RUN_SANDBOX_TESTS khác 1")
        for item in items:
            if "sandbox" in item.keywords:
                item.add_marker(no_sandbox)
    if os.environ.get("MONGODB_TEST_URI", "").strip() or _required():
        return
    skip = pytest.mark.skip(reason="MONGODB_TEST_URI chưa đặt")
    for item in items:
        if "mongo" in item.keywords:
            item.add_marker(skip)
