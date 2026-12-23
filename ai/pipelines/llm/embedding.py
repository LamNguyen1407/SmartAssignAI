"""Embedding: bản giả cho test/dev và `GeminiEmbedder` (google-genai 3.9.0)."""

import asyncio
import hashlib
import math
import re
import struct
import unicodedata
from collections.abc import Awaitable, Callable, Sequence
from typing import Any, Protocol

import httpx
import httpx2
from google import genai
from google.genai import errors, types

from app.settings import Settings
from pipelines.llm.errors import ProviderError

PROVIDER = "gemini"


class Embedder(Protocol):
    model: str

    async def embed(self, texts: Sequence[str]) -> list[list[float]]: ...


def _normalise(vector: Sequence[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in vector))
    if norm == 0:
        raise ProviderError(PROVIDER, "bad_embedding_response", retryable=False)
    return [x / norm for x in vector]


class FakeEmbedder:
    """Băm từ (feature hashing): văn bản chung nhiều từ thì gần nhau, không cần mạng (M2a-5)."""

    model = "fake-embedding"

    def __init__(self, dims: int = 768) -> None:
        self._dims = dims

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._one(t) for t in texts]

    def _one(self, text: str) -> list[float]:
        vector = [0.0] * self._dims
        for token in re.findall(r"\w+", unicodedata.normalize("NFC", text).casefold()):
            digest = hashlib.sha256(token.encode()).digest()
            vector[int.from_bytes(digest[:4], "big") % self._dims] += 1 if digest[4] & 1 else -1
        return _normalise(vector) if any(vector) else self._hash_text(text)

    def _hash_text(self, text: str) -> list[float]:
        values: list[float] = []
        counter = 0
        while len(values) < self._dims:
            digest = hashlib.sha256(f"{counter}:{text}".encode()).digest()
            values.extend(x / 2**31 for x in struct.unpack(">8i", digest))
            counter += 1
        return _normalise(values[: self._dims])


def _transient(error: BaseException) -> bool:
    """Spike ai-llm G6: APIError 429/>=500 hoặc lỗi truyền tải (gồm timeout) của httpx/httpx2."""
    if isinstance(error, errors.APIError):
        return error.code == 429 or error.code >= 500
    return isinstance(error, httpx2.TransportError | httpx.TransportError)


def _transient_code(error: BaseException) -> str:
    if isinstance(error, TimeoutError):
        return "timeout"
    if isinstance(error, errors.APIError) and error.code == 429:
        return "rate_limited"
    return "server_error"


class GeminiEmbedder:
    def __init__(
        self,
        client: Any,
        model: str,
        *,
        dims: int = 768,
        batch_size: int = 16,
        timeout_s: float = 30.0,
        retry_backoff_s: float = 2.0,
        batch_interval_s: float = 1.0,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._client = client
        self.model = model
        self._dims = dims
        self._batch_size = batch_size
        self._timeout_s = timeout_s
        self._retry_backoff_s = retry_backoff_s
        self._batch_interval_s = batch_interval_s
        self._sleep = sleep

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for start in range(0, len(texts), self._batch_size):
            if start:
                await self._sleep(self._batch_interval_s)
            out.extend(await self._embed_batch(texts[start : start + self._batch_size]))
        return out

    async def _embed_batch(self, batch: Sequence[str]) -> list[list[float]]:
        for attempt in (1, 2):
            try:
                async with asyncio.timeout(self._timeout_s):
                    response = await self._client.aio.models.embed_content(
                        model=self.model,
                        contents=[types.Content(parts=[types.Part(text=t)]) for t in batch],
                        config=types.EmbedContentConfig(output_dimensionality=self._dims),
                    )
            except (
                TimeoutError,
                errors.APIError,
                httpx.TransportError,
                httpx2.TransportError,
            ) as e:
                if not _transient(e) and not isinstance(e, TimeoutError):
                    status = e.code if isinstance(e, errors.APIError) else None
                    raise ProviderError(
                        PROVIDER, "request_rejected", retryable=False, status=status
                    ) from e
                if attempt == 2:
                    status = e.code if isinstance(e, errors.APIError) else None
                    raise ProviderError(
                        PROVIDER, _transient_code(e), retryable=True, status=status
                    ) from e
                await self._sleep(self._retry_backoff_s)
                continue
            return self._parse(response, len(batch))
        raise AssertionError("unreachable")

    def _parse(self, response: Any, expected: int) -> list[list[float]]:
        embeddings = list(response.embeddings or [])
        if len(embeddings) != expected:
            raise ProviderError(PROVIDER, "bad_embedding_response", retryable=False)
        vectors = [list(e.values or []) for e in embeddings]
        if any(len(v) != self._dims for v in vectors):
            raise ProviderError(PROVIDER, "bad_embedding_response", retryable=False)
        return [_normalise(v) for v in vectors]


def build_embedder(settings: Settings) -> Embedder:
    if settings.llm_provider == "fake":
        return FakeEmbedder()
    client = genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1)),
    )
    return GeminiEmbedder(
        client,
        settings.embedding_model,
        batch_size=settings.embed_batch_size,
        timeout_s=settings.embed_timeout_s,
        retry_backoff_s=settings.embed_retry_backoff_s,
        batch_interval_s=settings.embed_batch_interval_s,
    )
