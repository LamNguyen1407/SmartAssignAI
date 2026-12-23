import asyncio
import math
from types import SimpleNamespace

import pytest
from google.genai import errors, types

from pipelines.llm.embedding import FakeEmbedder, GeminiEmbedder
from pipelines.llm.errors import ProviderError

pytestmark = pytest.mark.anyio


def _norm(v: list[float]) -> float:
    return math.sqrt(sum(x * x for x in v))


async def test_fake_embedder_is_deterministic_and_unit_length() -> None:
    e = FakeEmbedder()
    a, b = await e.embed(["xin chào", "xin chào"])
    assert a == b and len(a) == 768
    assert abs(_norm(a) - 1) < 1e-6
    (c,) = await e.embed(["khác"])
    assert c != a
    assert e.model == "fake-embedding"


async def test_fake_embedder_is_lexical() -> None:
    query, fee, plate, abc, empty, marks = await FakeEmbedder().embed(
        [
            "phí chiếm chỗ 90 phút",
            "Phí chiếm chỗ tính theo khối 30 phút",
            "Chuẩn hoá biển số xe",
            "abc",
            "",
            "!!!",
        ]
    )

    def cos(a: list[float], b: list[float]) -> float:
        return sum(x * y for x, y in zip(a, b, strict=True))

    assert cos(query, fee) > cos(query, plate) + 0.3  # biên để vector ngẫu nhiên không qua được
    for vector in (query, abc, empty, marks):
        assert len(vector) == 768 and abs(_norm(vector) - 1) < 1e-6
    assert (await FakeEmbedder().embed(["phí chiếm chỗ 90 phút"]))[0] == query


class FakeModels:
    def __init__(self, script: list[object] | None = None, *, dims: int = 4, sleep_s: float = 0):
        self.calls: list[dict] = []
        self.script = list(script or [])
        self.dims = dims
        self.sleep_s = sleep_s

    async def embed_content(self, *, model: str, contents: list, config: object):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.sleep_s:
            await asyncio.sleep(self.sleep_s)
        if self.script:
            step = self.script.pop(0)
            if isinstance(step, BaseException):
                raise step
            if isinstance(step, int):  # trả thiếu: số vector
                return self._response(step)
        return self._response(len(contents))

    def _response(self, n: int) -> SimpleNamespace:
        vectors = [SimpleNamespace(values=[3.0] + [0.0] * (self.dims - 1)) for _ in range(n)]
        return SimpleNamespace(embeddings=vectors)


class Sleeper:
    def __init__(self) -> None:
        self.delays: list[float] = []

    async def __call__(self, delay: float) -> None:
        self.delays.append(delay)


def _embedder(models: FakeModels, sleeper: Sleeper, **kw: object) -> GeminiEmbedder:
    client = SimpleNamespace(aio=SimpleNamespace(models=models))
    return GeminiEmbedder(client, "m", dims=4, sleep=sleeper, **kw)


async def test_batches_wrap_each_text_in_content_and_normalise() -> None:
    models, sleeper = FakeModels(), Sleeper()
    out = await _embedder(models, sleeper).embed([f"t{i}" for i in range(20)])
    assert len(out) == 20
    assert [len(c["contents"]) for c in models.calls] == [16, 4]
    assert all(isinstance(x, types.Content) for x in models.calls[0]["contents"])
    assert models.calls[0]["config"].output_dimensionality == 4
    assert abs(_norm(out[0]) - 1) < 1e-9
    assert sleeper.delays == [1.0]


async def test_misaligned_response_is_permanent() -> None:
    models = FakeModels([15])
    with pytest.raises(ProviderError) as exc:
        await _embedder(models, Sleeper()).embed([f"t{i}" for i in range(16)])
    assert exc.value.retryable is False and exc.value.code == "bad_embedding_response"


async def test_wrong_dimension_is_permanent() -> None:
    models = FakeModels(dims=3)
    with pytest.raises(ProviderError) as exc:
        await _embedder(models, Sleeper()).embed(["a"])
    assert exc.value.retryable is False


async def test_server_error_is_retried_once_after_backoff() -> None:
    models, sleeper = FakeModels([errors.ServerError(503, {})]), Sleeper()
    out = await _embedder(models, sleeper).embed(["a"])
    assert len(out) == 1 and len(models.calls) == 2
    assert sleeper.delays == [2.0]


async def test_client_error_is_not_retried() -> None:
    models = FakeModels([errors.ClientError(400, {})])
    with pytest.raises(ProviderError) as exc:
        await _embedder(models, Sleeper()).embed(["a"])
    assert exc.value.retryable is False and len(models.calls) == 1


async def test_rate_limit_twice_is_retryable_provider_error() -> None:
    models = FakeModels([errors.ClientError(429, {}), errors.ClientError(429, {})])
    with pytest.raises(ProviderError) as exc:
        await _embedder(models, Sleeper()).embed(["a"])
    assert exc.value.retryable is True and exc.value.code == "rate_limited"
    assert len(models.calls) == 2


async def test_timeout_retries_once_then_retryable() -> None:
    models = FakeModels(sleep_s=5)
    loop = asyncio.get_running_loop()
    started = loop.time()
    with pytest.raises(ProviderError) as exc:
        await _embedder(models, Sleeper(), timeout_s=0.05).embed(["a"])
    assert exc.value.retryable is True and exc.value.code == "timeout"
    assert len(models.calls) == 2
    assert loop.time() - started < 1
