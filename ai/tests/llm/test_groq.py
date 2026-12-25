from types import SimpleNamespace

import groq
import httpx
import pytest

from pipelines.llm.errors import ProviderError
from pipelines.llm.groq import GroqProvider
from pipelines.llm.types import ChatMessage, Completion, GenerationOptions, Prompt, TextDelta

pytestmark = pytest.mark.anyio

PROMPT = Prompt(system="chỉ dẫn", messages=(ChatMessage("user", "hỏi"),))


def options(thinking: str = "low") -> GenerationOptions:
    return GenerationOptions(max_output_tokens=300, temperature=0.0, thinking=thinking)  # type: ignore[arg-type]


def chunk(
    content: str | None,
    *,
    usage=None,
    x_groq=None,
    model: str = "served-model",
    finish_reason: str | None = None,
):
    choices = (
        [SimpleNamespace(delta=SimpleNamespace(content=content), finish_reason=finish_reason)]
        if content is not None
        else []
    )
    return SimpleNamespace(choices=choices, usage=usage, x_groq=x_groq, model=model)


def usage(prompt: int, completion: int, *, cached: int | None = 0, reasoning: int | None = 0):
    return SimpleNamespace(
        prompt_tokens=prompt,
        completion_tokens=completion,
        prompt_tokens_details=None if cached is None else SimpleNamespace(cached_tokens=cached),
        completion_tokens_details=(
            None if reasoning is None else SimpleNamespace(reasoning_tokens=reasoning)
        ),
    )


class FakeStream:
    def __init__(self, items: list) -> None:
        self._items = items
        self.closed = False

    def __aiter__(self):
        return self._iterate()

    async def _iterate(self):
        for item in self._items:
            if isinstance(item, BaseException):
                raise item
            yield item

    async def close(self) -> None:
        self.closed = True


class FakeCompletions:
    def __init__(self, stream: FakeStream | None = None, error: BaseException | None = None):
        self.stream = stream
        self.error = error
        self.calls: list[dict] = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        if self.error is not None:
            raise self.error
        return self.stream


def provider_for(completions: FakeCompletions) -> GroqProvider:
    return GroqProvider(SimpleNamespace(chat=SimpleNamespace(completions=completions)))


async def run(provider: GroqProvider, model: str = "openai/gpt-oss-120b", opts=None) -> list:
    return [item async for item in provider.stream(model, PROMPT, opts or options())]


def status_error(cls, status: int):
    response = httpx.Response(status, request=httpx.Request("POST", "http://groq.test"))
    return cls("lỗi", response=response, body=None)


async def test_request_shape_for_gpt_oss() -> None:
    completions = FakeCompletions(FakeStream([chunk("a")]))
    await run(provider_for(completions))
    call = completions.calls[0]
    assert call["messages"][0] == {"role": "system", "content": "chỉ dẫn"}
    assert call["messages"][1] == {"role": "user", "content": "hỏi"}
    assert call["stream"] is True
    assert call["temperature"] == 0
    assert call["max_completion_tokens"] == 300
    assert call["include_reasoning"] is False
    assert call["reasoning_effort"] == "low"


async def test_reasoning_effort_follows_thinking_and_is_absent_for_other_models() -> None:
    completions = FakeCompletions(FakeStream([chunk("a")]))
    await run(provider_for(completions), opts=options("medium"))
    assert completions.calls[0]["reasoning_effort"] == "medium"

    other = FakeCompletions(FakeStream([chunk("a")]))
    await run(provider_for(other), model="llama-x")
    assert "reasoning_effort" not in other.calls[0]
    assert other.calls[0]["include_reasoning"] is False


async def test_usage_is_read_from_x_groq_when_not_on_the_chunk() -> None:
    stream = FakeStream(
        [
            chunk("Xin "),
            chunk("chào"),
            chunk(None, x_groq=SimpleNamespace(usage=usage(120, 8, cached=50, reasoning=3))),
        ]
    )
    stream_items = await run(provider_for(FakeCompletions(stream)))
    assert [i.text for i in stream_items if isinstance(i, TextDelta)] == ["Xin ", "chào"]
    done = stream_items[-1]
    assert isinstance(done, Completion)
    assert (done.usage.input_tokens, done.usage.output_tokens) == (120, 8)
    assert (done.usage.cached_tokens, done.usage.thinking_tokens) == (50, 3)
    assert done.usage.model == "served-model" and done.usage.provider == "groq"
    assert done.usage.llm_calls == 1
    assert stream.closed is True


async def test_usage_on_chunk_with_missing_details_counts_zero() -> None:
    stream = FakeStream([chunk("a", usage=usage(10, 2, cached=None, reasoning=None))])
    done = (await run(provider_for(FakeCompletions(stream))))[-1]
    assert isinstance(done, Completion)
    assert done.usage.cached_tokens == 0 and done.usage.thinking_tokens == 0


@pytest.mark.parametrize(
    "error",
    [
        status_error(groq.RateLimitError, 429),
        status_error(groq.InternalServerError, 503),
        groq.APIConnectionError(request=httpx.Request("POST", "http://groq.test")),
        groq.APITimeoutError(request=httpx.Request("POST", "http://groq.test")),
        httpx.ReadTimeout("slow"),
    ],
)
async def test_transient_errors_are_retryable(error: BaseException) -> None:
    with pytest.raises(ProviderError) as info:
        await run(provider_for(FakeCompletions(error=error)))
    assert info.value.retryable is True


async def test_error_event_mid_stream_is_retryable_and_bad_request_is_not() -> None:
    mid = groq.APIError("lỗi giữa stream", httpx.Request("POST", "http://groq.test"), body=None)
    with pytest.raises(ProviderError) as info:
        await run(provider_for(FakeCompletions(FakeStream([chunk("a"), mid]))))
    assert info.value.retryable is True

    with pytest.raises(ProviderError) as bad:
        await run(provider_for(FakeCompletions(error=status_error(groq.BadRequestError, 400))))
    assert bad.value.retryable is False and bad.value.status == 400


@pytest.mark.parametrize(("reason", "truncated"), [("length", True), ("stop", False)])
async def test_token_limit_marks_the_usage_as_truncated(reason: str, truncated: bool) -> None:
    stream = FakeStream([chunk("Trả lời"), chunk("", finish_reason=reason)])
    items = await run(provider_for(FakeCompletions(stream)))
    assert isinstance(items[-1], Completion) and items[-1].usage.truncated is truncated
