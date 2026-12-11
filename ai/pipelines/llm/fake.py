"""Provider giả cho test và dev: kịch bản quyết định câu trả lời, không cần mạng."""

import asyncio
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field

from pipelines.llm.errors import ProviderError
from pipelines.llm.types import Completion, GenerationOptions, Prompt, TextDelta, Usage


@dataclass
class FakeReply:
    chunks: list[str]
    delay_s: float = 0.0
    fail_before: ProviderError | None = None
    fail_after_chunks: int | None = None
    model: str = "fake-1"
    # suy nghĩ của model: adapter thật bỏ chúng, bản giả không bao giờ phát ra
    thoughts: list[str] = field(default_factory=list)
    usage: Usage | None = None


class FakeProvider:
    name = "fake"

    def __init__(self, script: Callable[[str, Prompt], FakeReply]) -> None:
        self._script = script
        self.calls: list[tuple[str, Prompt, GenerationOptions]] = []
        self.closed = 0

    async def stream(
        self, model: str, prompt: Prompt, options: GenerationOptions
    ) -> AsyncIterator[TextDelta | Completion]:
        self.calls.append((model, prompt, options))
        reply = self._script(model, prompt)
        try:
            if reply.fail_before is not None:
                raise reply.fail_before
            for index, chunk in enumerate(reply.chunks):
                if reply.fail_after_chunks is not None and index >= reply.fail_after_chunks:
                    raise self._interrupted()
                if reply.delay_s:
                    await asyncio.sleep(reply.delay_s)
                yield TextDelta(chunk)
            if reply.fail_after_chunks is not None and reply.fail_after_chunks >= len(reply.chunks):
                raise self._interrupted()
            usage = reply.usage or Usage(
                input_tokens=(len(prompt.system) + sum(len(m.content) for m in prompt.messages))
                // 3,
                output_tokens=sum(len(c) for c in reply.chunks) // 3,
                llm_calls=1,
                model=reply.model,
                provider=self.name,
            )
            yield Completion(usage)
        finally:
            self.closed += 1

    def _interrupted(self) -> ProviderError:
        return ProviderError(self.name, "server_error", retryable=True, status=503)
