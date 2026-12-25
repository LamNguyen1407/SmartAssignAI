import asyncio
from types import SimpleNamespace

import httpx2
import pytest
from google.genai import errors, types

from pipelines.llm.errors import ProviderError
from pipelines.llm.gemini import GeminiProvider
from pipelines.llm.types import ChatMessage, Completion, GenerationOptions, Prompt, TextDelta

pytestmark = pytest.mark.anyio

PROMPT = Prompt(
    system="chỉ dẫn hệ thống",
    messages=(
        ChatMessage("user", "hỏi 1"),
        ChatMessage("assistant", "đáp 1"),
        ChatMessage("user", "hỏi 2"),
    ),
)


def options(thinking: str = "low") -> GenerationOptions:
    return GenerationOptions(max_output_tokens=256, temperature=0.0, thinking=thinking)  # type: ignore[arg-type]


def chunk(
    text: str | None = None,
    *,
    thought: bool = False,
    usage: dict | None = None,
    model_version: str | None = None,
    finish_reason: str | None = None,
) -> types.GenerateContentResponse:
    body: dict = {}
    if text is not None:
        body["candidates"] = [
            {"content": {"role": "model", "parts": [{"text": text, "thought": thought or None}]}}
        ]
        body["candidates"][0]["finish_reason"] = finish_reason
    if usage is not None:
        body["usage_metadata"] = usage
    if model_version is not None:
        body["model_version"] = model_version
    return types.GenerateContentResponse.model_validate(body)


class FakeModels:
    def __init__(self, items: list, *, raise_on_open: BaseException | None = None) -> None:
        self.items = items
        self.raise_on_open = raise_on_open
        self.calls: list[dict] = []
        self.stream_finished = asyncio.Event()

    async def generate_content_stream(self, *, model: str, contents: list, config: object):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.raise_on_open is not None:
            raise self.raise_on_open
        return self._gen()

    async def _gen(self):
        try:
            for item in self.items:
                if isinstance(item, BaseException):
                    raise item
                yield item
                await asyncio.sleep(0)
        finally:
            self.stream_finished.set()


def provider_for(models: FakeModels) -> GeminiProvider:
    return GeminiProvider(SimpleNamespace(aio=SimpleNamespace(models=models)))


async def run(provider: GeminiProvider, opts: GenerationOptions | None = None) -> list:
    return [item async for item in provider.stream("gemini-x", PROMPT, opts or options())]


async def test_sends_system_instruction_contents_and_thinking_config() -> None:
    models = FakeModels([chunk("xin chào")])
    await run(provider_for(models))
    call = models.calls[0]
    config = call["config"]
    assert call["model"] == "gemini-x"
    assert config.system_instruction == "chỉ dẫn hệ thống"
    assert config.temperature == 0
    assert config.max_output_tokens == 256
    assert config.thinking_config is not None
    assert config.thinking_config.include_thoughts is False
    assert [c.role for c in call["contents"]] == ["user", "model", "user"]
    assert call["contents"][1].parts[0].text == "đáp 1"


@pytest.mark.parametrize(
    ("level", "expected"),
    [("low", types.ThinkingLevel.LOW), ("medium", types.ThinkingLevel.MEDIUM)],
)
async def test_thinking_level_follows_options(level: str, expected: types.ThinkingLevel) -> None:
    models = FakeModels([chunk("a")])
    await run(provider_for(models), options(level))
    assert models.calls[0]["config"].thinking_config.thinking_level == expected


async def test_thought_parts_are_never_emitted_and_usage_is_reported() -> None:
    models = FakeModels(
        [
            chunk("suy nghĩ riêng", thought=True, model_version="gemini-x-001"),
            chunk("Trả lời", usage={"prompt_token_count": 100, "candidates_token_count": 7}),
            chunk(
                "!",
                usage={
                    "prompt_token_count": 100,
                    "candidates_token_count": 9,
                    "cached_content_token_count": 40,
                    "thoughts_token_count": 5,
                },
            ),
            chunk(),  # chunk cuối không mang usage lẫn model_version (spike G4a)
        ]
    )
    items = await run(provider_for(models))
    assert [i.text for i in items if isinstance(i, TextDelta)] == ["Trả lời", "!"]
    done = items[-1]
    assert isinstance(done, Completion)
    assert done.usage.input_tokens == 100
    assert done.usage.output_tokens == 9
    assert done.usage.cached_tokens == 40
    assert done.usage.thinking_tokens == 5
    assert done.usage.llm_calls == 1
    assert done.usage.model == "gemini-x-001"
    assert done.usage.provider == "gemini"


async def test_missing_usage_and_model_version_fall_back_to_zero_and_requested_model() -> None:
    items = await run(provider_for(FakeModels([chunk("a")])))
    done = items[-1]
    assert isinstance(done, Completion)
    assert done.usage.input_tokens == 0 and done.usage.model == "gemini-x"


async def test_rate_limit_is_retryable_and_bad_request_is_not() -> None:
    limited = errors.ClientError(429, {"error": {"message": "quota"}})
    with pytest.raises(ProviderError) as info:
        await run(provider_for(FakeModels([], raise_on_open=limited)))
    assert info.value.retryable is True and info.value.status == 429

    rejected = errors.ClientError(400, {"error": {"message": "bad"}})
    with pytest.raises(ProviderError) as info:
        await run(provider_for(FakeModels([], raise_on_open=rejected)))
    assert info.value.retryable is False and info.value.status == 400


async def test_server_error_mid_stream_and_transport_error_are_retryable() -> None:
    mid = errors.ServerError(500, {"error": {"message": "x"}})
    with pytest.raises(ProviderError) as info:
        await run(provider_for(FakeModels([chunk("a"), mid])))
    assert info.value.retryable is True

    timeout = httpx2.ReadTimeout("slow")
    with pytest.raises(ProviderError) as info:
        await run(provider_for(FakeModels([timeout])))
    assert info.value.retryable is True


async def test_unreadable_response_is_a_retryable_provider_error() -> None:
    broken = errors.UnknownApiResponseError("noi-dung-rieng")
    with pytest.raises(ProviderError) as info:
        await run(provider_for(FakeModels([chunk("a"), broken])))
    assert (info.value.code, info.value.retryable) == ("invalid_response", True)
    assert "noi-dung-rieng" not in str(info.value)


async def test_closing_the_provider_stream_cancels_the_sdk_iteration_task() -> None:
    models = FakeModels([chunk("a"), chunk("b"), chunk("c")])
    iterator = provider_for(models).stream("gemini-x", PROMPT, options())
    first = await iterator.__anext__()
    assert isinstance(first, TextDelta)
    await iterator.aclose()  # type: ignore[attr-defined]
    await asyncio.wait_for(models.stream_finished.wait(), 1)


@pytest.mark.parametrize(("reason", "truncated"), [("MAX_TOKENS", True), ("STOP", False)])
async def test_token_limit_marks_the_usage_as_truncated(reason: str, truncated: bool) -> None:
    items = await run(provider_for(FakeModels([chunk("Trả"), chunk(" lời", finish_reason=reason)])))
    assert isinstance(items[-1], Completion) and items[-1].usage.truncated is truncated
