"""`LlmClient`: model chính + dự phòng, thử lại một lần, timeout và ngân sách thời gian (C3, C15)."""

import asyncio
import logging
import time
from collections.abc import AsyncIterator, Callable, Mapping, Sequence
from dataclasses import replace

from app.logging import log_event
from pipelines.kb.tokens import estimate_tokens
from pipelines.llm.errors import ProviderError
from pipelines.llm.types import (
    Completion,
    DeadlineExceeded,
    GenerationOptions,
    LlmError,
    LlmProvider,
    LlmUnavailable,
    ModelRoute,
    Prompt,
    StreamInterrupted,
    TextDelta,
    Usage,
)

logger = logging.getLogger("ai.llm")

ATTEMPTS_PER_ROUTE = 2


class LlmStream:
    """Duyệt bằng `async for` ra từng đoạn chữ; `usage` đầy đủ sau khi hết."""

    def __init__(self, source: AsyncIterator[str]) -> None:
        self._source = source
        self.usage = Usage()

    def __aiter__(self) -> "LlmStream":
        return self

    async def __anext__(self) -> str:
        return await self._source.__anext__()

    async def aclose(self) -> None:
        aclose = getattr(self._source, "aclose", None)
        if aclose is not None:
            await aclose()


class LlmClient:
    def __init__(
        self,
        providers: Mapping[str, LlmProvider],
        routes: Sequence[ModelRoute],
        *,
        first_token_timeout_s: float,
        idle_timeout_s: float,
        chars_per_token: float = 3.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._providers = providers
        self._routes = tuple(routes)
        self._first_token_timeout_s = first_token_timeout_s
        self._idle_timeout_s = idle_timeout_s
        self._chars_per_token = chars_per_token
        self._clock = clock

    def stream(self, prompt: Prompt, options: GenerationOptions, *, deadline: float) -> LlmStream:
        holder: list[LlmStream] = []
        stream = LlmStream(self._run(holder, prompt, options, deadline))
        holder.append(stream)
        return stream

    async def complete(
        self, prompt: Prompt, options: GenerationOptions, *, deadline: float
    ) -> tuple[str, Usage]:
        stream = self.stream(prompt, options, deadline=deadline)
        try:
            text = "".join([chunk async for chunk in stream])
        except LlmError as error:
            error.usage = stream.usage
            raise
        finally:
            await stream.aclose()
        return text, stream.usage

    async def _run(
        self,
        holder: list[LlmStream],
        prompt: Prompt,
        options: GenerationOptions,
        deadline: float,
    ) -> AsyncIterator[str]:
        stream = holder[0]
        estimate = estimate_tokens(
            prompt.system + "".join(m.content for m in prompt.messages), self._chars_per_token
        )
        calls = 0
        for route in self._routes:
            if route.max_input_tokens is not None and estimate > route.max_input_tokens:
                log_event(
                    logger,
                    "llm_route_skipped",
                    provider=route.provider,
                    model=route.model,
                    estimatedTokens=estimate,
                    limit=route.max_input_tokens,
                )
                continue
            provider = self._providers[route.provider]
            for _ in range(ATTEMPTS_PER_ROUTE):
                if deadline - self._clock() <= 0:
                    raise DeadlineExceeded
                calls += 1
                stream.usage = replace(stream.usage, llm_calls=calls)
                emitted = False
                completion: Completion | None = None
                failure: BaseException | None = None
                iterator = provider.stream(route.model, prompt, options).__aiter__()
                try:
                    while True:
                        remaining = deadline - self._clock()
                        limit = self._idle_timeout_s if emitted else self._first_token_timeout_s
                        if remaining <= 0:
                            raise DeadlineExceeded
                        try:
                            async with asyncio.timeout(min(limit, remaining)):
                                item = await iterator.__anext__()
                        except StopAsyncIteration:
                            break
                        except TimeoutError as error:
                            if remaining <= limit:
                                raise DeadlineExceeded from error
                            failure = error
                            break
                        except ProviderError as error:
                            failure = error
                            break
                        if isinstance(item, TextDelta):
                            if item.text:
                                emitted = True
                                yield item.text
                        else:
                            completion = item
                finally:
                    aclose = getattr(iterator, "aclose", None)
                    if aclose is not None:
                        await aclose()
                if failure is None:
                    served = completion.usage if completion else Usage()
                    stream.usage = replace(
                        served,
                        llm_calls=calls,
                        model=served.model or route.model,
                        provider=served.provider or route.provider,
                    )
                    return
                if emitted:
                    raise StreamInterrupted(type(failure).__name__) from failure
                code = failure.code if isinstance(failure, ProviderError) else "timeout"
                log_event(
                    logger,
                    "llm_attempt_failed",
                    provider=route.provider,
                    model=route.model,
                    code=code,
                )
                if isinstance(failure, ProviderError) and not failure.retryable:
                    break
        raise LlmUnavailable("mọi route đều lỗi hoặc bị bỏ")
