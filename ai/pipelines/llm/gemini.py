"""Adapter Gemini (google-genai 3.9.0).

Đã xác nhận bằng introspection trên SDK đã cài (2026-12-11):
- `types.Content(role="user"|"model", parts=[types.Part(text=…)])`, `Part.thought`;
- `types.ThinkingLevel` có MINIMAL, LOW, MEDIUM, HIGH; `ThinkingConfig(thinking_level,
  include_thoughts, thinking_budget)`; `GenerateContentConfig.automatic_continuation` có;
- tắt retry của SDK: `HttpOptions(retry_options=HttpRetryOptions(attempts=1))` (xem `build_llm_client`);
- `aclose()` của generator SDK không đóng kết nối HTTP (spike ai-llm G7, kiểm lại KL2) nên duyệt
  SDK trong một task riêng và huỷ task đó khi dừng;
- usage và `model_version` lấy giá trị khác `None` gần nhất, chunk cuối có thể không mang (G4a);
- lỗi tạm thời gồm `APIError` 429/>=500 và lỗi truyền tải của cả `httpx` lẫn `httpx2` (G6).
"""

import asyncio
import contextlib
from collections.abc import AsyncIterator
from typing import Any

import httpx
import httpx2
from google.genai import errors, types

from pipelines.llm.errors import ProviderError
from pipelines.llm.types import Completion, GenerationOptions, Prompt, TextDelta, Usage

PROVIDER = "gemini"

_THINKING = {
    "minimal": types.ThinkingLevel.MINIMAL,
    "low": types.ThinkingLevel.LOW,
    "medium": types.ThinkingLevel.MEDIUM,
    "high": types.ThinkingLevel.HIGH,
}
_END = object()


def to_provider_error(error: BaseException) -> ProviderError:
    if isinstance(error, errors.APIError):
        status = error.code
        if status == 429:
            return ProviderError(PROVIDER, "rate_limited", retryable=True, status=status)
        if status >= 500:
            return ProviderError(PROVIDER, "server_error", retryable=True, status=status)
        return ProviderError(PROVIDER, "request_rejected", retryable=False, status=status)
    if isinstance(error, errors.UnknownApiResponseError):
        return ProviderError(PROVIDER, "invalid_response", retryable=True)
    return ProviderError(PROVIDER, "connection_error", retryable=True)


async def _stream_in_task(client: Any, **kwargs: Any) -> AsyncIterator[Any]:
    queue: asyncio.Queue[object] = asyncio.Queue(maxsize=1)

    async def pump() -> None:
        try:
            async for chunk in await client.aio.models.generate_content_stream(**kwargs):
                await queue.put(chunk)
            await queue.put(_END)
        except Exception as error:  # noqa: BLE001 - chuyển cho người duyệt; CancelledError đi qua
            await queue.put(error)

    task = asyncio.create_task(pump())
    try:
        while (item := await queue.get()) is not _END:
            if isinstance(item, Exception):
                raise item
            yield item
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


class GeminiProvider:
    name = PROVIDER

    def __init__(self, client: Any) -> None:
        self._client = client

    async def stream(
        self, model: str, prompt: Prompt, options: GenerationOptions
    ) -> AsyncIterator[TextDelta | Completion]:
        config = types.GenerateContentConfig(
            system_instruction=prompt.system,
            temperature=options.temperature,
            max_output_tokens=options.max_output_tokens,
            thinking_config=types.ThinkingConfig(
                thinking_level=_THINKING[options.thinking], include_thoughts=False
            ),
            automatic_continuation=False,
        )
        contents = [
            types.Content(
                role="user" if m.role == "user" else "model", parts=[types.Part(text=m.content)]
            )
            for m in prompt.messages
        ]
        usage_metadata = None
        served = model
        truncated = False
        source = _stream_in_task(self._client, model=model, contents=contents, config=config)
        try:
            async for chunk in source:
                if chunk.usage_metadata is not None:
                    usage_metadata = chunk.usage_metadata
                if chunk.model_version:
                    served = chunk.model_version
                candidate = chunk.candidates[0] if chunk.candidates else None
                if candidate and candidate.finish_reason is types.FinishReason.MAX_TOKENS:
                    truncated = True
                parts = (candidate.content.parts if candidate and candidate.content else None) or []
                for part in parts:
                    if part.text and not part.thought:
                        yield TextDelta(part.text)
        except (
            errors.APIError,
            errors.UnknownApiResponseError,
            httpx2.TransportError,
            httpx.TransportError,
        ) as error:
            raise to_provider_error(error) from error
        finally:
            await source.aclose()
        meta = usage_metadata
        yield Completion(
            Usage(
                input_tokens=(meta.prompt_token_count or 0) if meta else 0,
                output_tokens=(meta.candidates_token_count or 0) if meta else 0,
                cached_tokens=(meta.cached_content_token_count or 0) if meta else 0,
                thinking_tokens=(meta.thoughts_token_count or 0) if meta else 0,
                llm_calls=1,
                model=served,
                provider=PROVIDER,
                truncated=truncated,
            )
        )
