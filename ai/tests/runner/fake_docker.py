"""Client Docker giả cho test đơn vị của `DockerSandbox` và `health`; không chạm daemon nào."""

from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any, Self


@dataclass
class Outcome:
    """Kịch bản của một container chạy lệnh."""

    exit_code: int = 0
    duration_s: float = 0.05  # theo `StartedAt`, `FinishedAt` của daemon
    waited_s: float = 0.0  # theo đồng hồ của `runner` (`FakeDockerClient.monotonic`)
    oom_killed: bool = False
    stdout: Iterable[bytes] = (b"",)
    stderr: Iterable[bytes] = (b"",)
    log_tail: bytes = b""  # byte thô sau khung cuối
    log_error: Exception | None = None  # ném sau khi đã trả hết các khung


class _NoPrune:
    @property
    def prune(self) -> None:
        raise AssertionError("không bao giờ được prune")


def log_frame(data: bytes, stream: int = 1) -> bytes:
    """Khung log của Docker Engine API: loại luồng, ba byte 0, độ dài 4 byte big-endian."""
    return bytes([stream, 0, 0, 0]) + len(data).to_bytes(4) + data


class FakeLogResponse:
    """Phần của `requests.Response` mà `DockerSandbox` dùng khi đọc log."""

    def __init__(self, outcome: Outcome, stream: int) -> None:
        self._outcome = outcome
        self._stream = stream
        self.taken = 0
        self.closed = False

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.closed = True

    def raise_for_status(self) -> None:
        pass

    def iter_content(self, chunk_size: int) -> Iterator[bytes]:
        for data in self._outcome.stdout if self._stream == 1 else self._outcome.stderr:
            self.taken += 1
            yield log_frame(data, self._stream)
        yield self._outcome.log_tail
        if self._outcome.log_error:
            raise self._outcome.log_error


class _Api:
    """`docker.APIClient`: một `requests.Session` có thêm địa chỉ và phiên bản."""

    base_url = "http+docker://localhost"
    api_version = "1.47"

    def __init__(self, client: "FakeDockerClient") -> None:
        self._client = client

    def get(
        self, url: str, *, params: dict[str, int], stream: bool, timeout: float
    ) -> FakeLogResponse:
        assert stream is True and timeout > 0
        assert params["follow"] == 0 and params["stdout"] != params["stderr"]
        [container] = [c for c in self._client.containers.items if f"/containers/{c.id}/" in url]
        assert url == f"{self.base_url}/v{self.api_version}/containers/{container.id}/logs"
        container._call("logs")
        response = FakeLogResponse(container.outcome, 1 if params["stdout"] else 2)
        container.streams.append(response)
        return response


@dataclass
class FakeContainer(_NoPrune):
    client: "FakeDockerClient"
    image: str
    command: list[str]
    options: dict[str, Any]
    outcome: Outcome
    archives: list[tuple[str, list[bytes]]] = field(default_factory=list)
    events: list[str] = field(default_factory=list)
    streams: list[FakeLogResponse] = field(default_factory=list)
    attrs: dict[str, Any] = field(default_factory=dict)

    @property
    def id(self) -> str:
        return f"c{self.client.containers.created.index(self)}"

    @property
    def labels(self) -> dict[str, str]:
        return self.options.get("labels", {})

    def _call(self, name: str) -> None:
        self.events.append(name)
        self.client.check(name)

    def put_archive(self, path: str, data: Iterable[bytes]) -> bool:
        self._call("put_archive")
        self.archives.append((path, list(data)))
        return True

    def start(self) -> None:
        self._call("start")

    def wait(self, *, timeout: float) -> dict[str, Any]:
        self._call("wait")
        self.client.wait_timeouts.append(timeout)
        self.client.now += self.outcome.waited_s
        return {"StatusCode": self.outcome.exit_code}

    def kill(self) -> None:
        self._call("kill")

    def reload(self) -> None:
        self._call("reload")
        # Docker ghi 9 chữ số lẻ của giây.
        self.attrs = {
            "State": {
                "ExitCode": self.outcome.exit_code,
                "OOMKilled": self.outcome.oom_killed,
                "StartedAt": "2026-12-11T08:00:00.000000000Z",
                "FinishedAt": f"2026-12-11T08:00:{self.outcome.duration_s:012.9f}Z",
            }
        }

    def remove(self, *, force: bool) -> None:
        assert force is True
        self._call("remove")
        self.client.containers.items.remove(self)


@dataclass
class FakeVolume(_NoPrune):
    client: "FakeDockerClient"
    name: str
    labels: dict[str, str]

    def remove(self, *, force: bool) -> None:
        assert force is True
        self.client.check("volume.remove")
        self.client.volumes.items.remove(self)


class _Collection(_NoPrune):
    def __init__(self, client: "FakeDockerClient") -> None:
        self._client = client
        self.items: list[Any] = []
        self.created: list[Any] = []
        self.filters: list[dict[str, Any]] = []

    def _add(self, item: Any) -> Any:
        self.items.append(item)
        self.created.append(item)
        return item

    def _matching(self, filters: dict[str, Any]) -> list[Any]:
        self.filters.append(filters)
        wanted = [label.split("=", 1) for label in filters["label"]]
        return [i for i in self.items if all(i.labels.get(k) == v for k, v in wanted)]


class _Containers(_Collection):
    def create(self, image: str, command: list[str], **options: Any) -> FakeContainer:
        self._client.check("create")
        # Stager chạy `true` và không start; mọi container khác lấy kịch bản kế tiếp.
        is_run = command != ["true"] and self._client.outcomes
        outcome = self._client.outcomes.pop(0) if is_run else Outcome()
        return self._add(FakeContainer(self._client, image, command, options, outcome))

    @property
    def runs(self) -> list[FakeContainer]:
        return [c for c in self.created if c.command != ["true"]]

    @property
    def stagers(self) -> list[FakeContainer]:
        return [c for c in self.created if c.command == ["true"]]

    # Đặt cuối: sau dòng này `list[...]` trong thân class là chính method (Python 3.12 đọc ngay).
    def list(self, *, all: bool, filters: dict[str, Any]) -> list[Any]:
        assert all is True
        self._client.check("containers.list")
        return self._matching(filters)


class _Volumes(_Collection):
    def create(self, name: str, *, labels: dict[str, str]) -> FakeVolume:
        self._client.check("volumes.create")
        return self._add(FakeVolume(self._client, name, labels))

    def list(self, *, filters: dict[str, Any]) -> list[Any]:
        self._client.check("volumes.list")
        return self._matching(filters)


class _Images(_NoPrune):
    def __init__(self, client: "FakeDockerClient") -> None:
        self._client = client

    def get(self, name: str) -> object:
        self._client.check("images.get")
        return SimpleNamespace(id=f"sha256:{name}")


class FakeDockerClient(_NoPrune):
    """`errors[<tên lời gọi>]`: exception ném ở mọi lần gọi đó."""

    def __init__(self, *outcomes: Outcome, errors: dict[str, Exception] | None = None) -> None:
        self.outcomes = list(outcomes)
        self.errors = errors or {}
        self.wait_timeouts: list[float] = []
        self.now = 100.0
        self.containers = _Containers(self)
        self.volumes = _Volumes(self)
        self.images = _Images(self)
        self.api = _Api(self)

    def check(self, call: str) -> None:
        if call in self.errors:
            raise self.errors[call]

    def monotonic(self) -> float:
        return self.now

    def ping(self) -> bool:
        self.check("ping")
        return True
