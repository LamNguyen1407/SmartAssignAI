"""Adapter Groq (groq 1.7.0). Dạng gọi và phân loại lỗi theo spike ai-llm Q1, Q2a, Q3, Q5."""

from collections.abc import AsyncIterator
from typing import Any

import groq
import httpx

from pipelines.llm.errors import ProviderError
from pipelines.llm.types import Completion, GenerationOptions, Prompt, TextDelta, Usage

PROVIDER = "groq"
_EFFORT = {"minimal": "low", "low": "low", "medium": "medium", "high": "high"}


def to_provider_error(error: BaseException) -> ProviderError:
    status = getattr(error, "status_code", None)
    if isinstance(error, groq.RateLimitError):
        return ProviderError(PROVIDER, "rate_limited", retryable=True, status=status)
    if isinstance(error, groq.InternalServerError):
        return ProviderError(PROVIDER, "server_error", retryable=True, status=status)
    if isinstance(error, groq.APIStatusError):
        return ProviderError(PROVIDER, "request_rejected", retryable=False, status=status)
    # APIConnectionError, APITimeoutError, httpx.TransportError, APIError giữa stream
    return ProviderError(PROVIDER, "connection_error", retryable=True)


class GroqProvider:
    name = PROVIDER

    def __init__(self, client: Any) -> None:
        self._client = client

    async def stream(
        self, model: str, prompt: Prompt, options: GenerationOptions
    ) -> AsyncIterator[TextDelta | Completion]:
        extra: dict[str, str] = {}
        if model.startswith("openai/gpt-oss"):
            extra["reasoning_effort"] = _EFFORT[options.thinking]
        messages = [
            {"role": "system", "content": prompt.system},
            *({"role": m.role, "content": m.content} for m in prompt.messages),
        ]
        usage = None
        served = model
        truncated = False
        try:
            sdk_stream = await self._client.chat.completions.create(
                model=model,
                messages=messages,
                stream=True,
                temperature=options.temperature,
                max_completion_tokens=options.max_output_tokens,
                include_reasoning=False,
                **extra,
            )
        except (groq.APIError, httpx.TransportError) as error:
            raise to_provider_error(error) from error
        try:
            async for chunk in sdk_stream:
                found = chunk.usage or (chunk.x_groq.usage if chunk.x_groq else None)
                if found:
                    usage = found
                if chunk.model:
                    served = chunk.model
                if chunk.choices and chunk.choices[0].finish_reason == "length":
                    truncated = True
                if chunk.choices and chunk.choices[0].delta.content:
                    yield TextDelta(chunk.choices[0].delta.content)
        except (groq.APIError, httpx.TransportError) as error:
            raise to_provider_error(error) from error
        finally:
            await sdk_stream.close()
        prompt_details = usage.prompt_tokens_details if usage else None
        completion_details = usage.completion_tokens_details if usage else None
        yield Completion(
            Usage(
                input_tokens=(usage.prompt_tokens or 0) if usage else 0,
                output_tokens=(usage.completion_tokens or 0) if usage else 0,
                cached_tokens=((prompt_details.cached_tokens or 0) if prompt_details else 0),
                thinking_tokens=(
                    (completion_details.reasoning_tokens or 0) if completion_details else 0
                ),
                llm_calls=1,
                model=served,
                provider=PROVIDER,
                truncated=truncated,
            )
        )
