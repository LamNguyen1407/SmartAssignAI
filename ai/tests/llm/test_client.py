import asyncio

import pytest

from pipelines.llm.client import LlmClient
from pipelines.llm.errors import ProviderError
from pipelines.llm.fake import FakeProvider, FakeReply
from pipelines.llm.types import (
    ChatMessage,
    DeadlineExceeded,
    GenerationOptions,
    LlmUnavailable,
    ModelRoute,
    Prompt,
    StreamInterrupted,
    Usage,
    merge_usage,
    parse_model_route,
)

pytestmark = pytest.mark.anyio

OPTIONS = GenerationOptions(max_output_tokens=100, temperature=0.0, thinking="low")


def prompt(size: int = 10) -> Prompt:
    return Prompt(system="s" * size, messages=(ChatMessage("user", "hỏi"),))


def transient(code: str = "rate_limited", status: int = 429) -> ProviderError:
    return ProviderError("fake", code, retryable=True, status=status)


def rejected() -> ProviderError:
    return ProviderError("fake", "request_rejected", retryable=False, status=400)


def sequence(*replies: FakeReply):
    """Kịch bản trả lần lượt từng FakeReply (lần cuối lặp lại)."""
    items = list(replies)

    def script(model: str, p: Prompt) -> FakeReply:
        return items.pop(0) if len(items) > 1 else items[0]

    return script


def client_for(
    primary: FakeProvider,
    fallback: FakeProvider | None = None,
    *,
    routes: list[ModelRoute] | None = None,
    first: float = 1.0,
    idle: float = 1.0,
    clock=None,
) -> LlmClient:
    providers = {"fake": primary}
    default_routes = [ModelRoute("fake", "main")]
    if fallback is not None:
        providers["fake2"] = fallback
        default_routes.append(ModelRoute("fake2", "backup"))
    kwargs = {} if clock is None else {"clock": clock}
    return LlmClient(
        providers,
        routes or default_routes,
        first_token_timeout_s=first,
        idle_timeout_s=idle,
        **kwargs,
    )


async def collect(stream) -> str:
    return "".join([t async for t in stream])


def far() -> float:
    return 10**12


def test_parse_model_route() -> None:
    assert parse_model_route("groq:openai/gpt-oss-120b") == ModelRoute(
        "groq", "openai/gpt-oss-120b", None
    )
    with pytest.raises(ValueError):
        parse_model_route("khong-co-dau-hai-cham")


async def test_streams_text_and_reports_served_model() -> None:
    provider = FakeProvider(sequence(FakeReply(chunks=["xin ", "chào"], model="served-1")))
    stream = client_for(provider).stream(prompt(), OPTIONS, deadline=far())
    assert await collect(stream) == "xin chào"
    assert stream.usage.model == "served-1"
    assert stream.usage.provider == "fake"
    assert stream.usage.llm_calls == 1
    assert provider.calls[0][0] == "main"


async def test_retries_once_on_429_then_succeeds() -> None:
    provider = FakeProvider(
        sequence(FakeReply(chunks=[], fail_before=transient()), FakeReply(chunks=["ok"]))
    )
    stream = client_for(provider).stream(prompt(), OPTIONS, deadline=far())
    assert await collect(stream) == "ok"
    assert stream.usage.llm_calls == 2
    assert [c[0] for c in provider.calls] == ["main", "main"]


async def test_falls_back_after_two_transient_failures() -> None:
    primary = FakeProvider(
        sequence(FakeReply(chunks=[], fail_before=transient("server_error", 503)))
    )
    fallback = FakeProvider(sequence(FakeReply(chunks=["dự phòng"], model="fake-2")))
    stream = client_for(primary, fallback).stream(prompt(), OPTIONS, deadline=far())
    assert await collect(stream) == "dự phòng"
    assert stream.usage.model == "fake-2"
    assert stream.usage.llm_calls == 3
    assert len(primary.calls) == 2 and len(fallback.calls) == 1


async def test_non_transient_error_skips_retry() -> None:
    primary = FakeProvider(sequence(FakeReply(chunks=[], fail_before=rejected())))
    fallback = FakeProvider(sequence(FakeReply(chunks=["ok"])))
    stream = client_for(primary, fallback).stream(prompt(), OPTIONS, deadline=far())
    assert await collect(stream) == "ok"
    assert stream.usage.llm_calls == 2
    assert len(primary.calls) == 1


async def test_first_token_timeout_counts_as_transient() -> None:
    primary = FakeProvider(sequence(FakeReply(chunks=["chậm"], delay_s=0.3)))
    fallback = FakeProvider(sequence(FakeReply(chunks=["nhanh"])))
    stream = client_for(primary, fallback, first=0.05).stream(prompt(), OPTIONS, deadline=far())
    assert await collect(stream) == "nhanh"
    assert len(primary.calls) == 2
    assert stream.usage.llm_calls == 3


async def test_error_after_first_delta_raises_stream_interrupted() -> None:
    primary = FakeProvider(sequence(FakeReply(chunks=["a", "b"], fail_after_chunks=1)))
    fallback = FakeProvider(sequence(FakeReply(chunks=["x"])))
    stream = client_for(primary, fallback).stream(prompt(), OPTIONS, deadline=far())
    got: list[str] = []
    with pytest.raises(StreamInterrupted):
        async for text in stream:
            got.append(text)
    assert got == ["a"]
    assert len(fallback.calls) == 0
    assert len(primary.calls) == 1


async def test_idle_timeout_after_first_delta_raises_stream_interrupted() -> None:
    primary = FakeProvider(sequence(FakeReply(chunks=["a", "b"], delay_s=0.2)))
    stream = client_for(primary, first=1.0, idle=0.05).stream(prompt(), OPTIONS, deadline=far())
    # chữ đầu tới sau 0,2 s (< first=1,0) rồi chữ sau cũng 0,2 s (> idle=0,05)
    with pytest.raises(StreamInterrupted):
        await collect(stream)


async def test_all_routes_fail_raises_llm_unavailable() -> None:
    bad = FakeReply(chunks=[], fail_before=transient("server_error", 503))
    primary = FakeProvider(sequence(bad))
    fallback = FakeProvider(sequence(bad))
    stream = client_for(primary, fallback).stream(prompt(), OPTIONS, deadline=far())
    with pytest.raises(LlmUnavailable):
        await collect(stream)
    assert len(primary.calls) == 2 and len(fallback.calls) == 2


async def test_skips_route_over_input_limit() -> None:
    bad = FakeReply(chunks=[], fail_before=transient("server_error", 503))
    routes = [ModelRoute("fake", "main"), ModelRoute("fake2", "backup", max_input_tokens=100)]
    primary = FakeProvider(sequence(bad))
    fallback = FakeProvider(sequence(FakeReply(chunks=["ok"])))
    stream = client_for(primary, fallback, routes=routes).stream(
        prompt(1000), OPTIONS, deadline=far()
    )
    with pytest.raises(LlmUnavailable):
        await collect(stream)
    assert len(fallback.calls) == 0
    assert stream.usage.llm_calls == 2

    primary2 = FakeProvider(sequence(bad))
    fallback2 = FakeProvider(sequence(FakeReply(chunks=["ok"])))
    small = client_for(primary2, fallback2, routes=routes).stream(
        prompt(90), OPTIONS, deadline=far()
    )
    assert await collect(small) == "ok"
    assert len(fallback2.calls) == 1


async def test_complete_returns_text_and_usage() -> None:
    provider = FakeProvider(sequence(FakeReply(chunks=["a", "b"], model="m")))
    text, usage = await client_for(provider).complete(prompt(), OPTIONS, deadline=far())
    assert text == "ab"
    assert usage.llm_calls == 1 and usage.model == "m"

    primary = FakeProvider(sequence(FakeReply(chunks=[], fail_before=transient("e", 503))))
    fallback = FakeProvider(sequence(FakeReply(chunks=["dp"], model="fb")))
    text, usage = await client_for(primary, fallback).complete(prompt(), OPTIONS, deadline=far())
    assert text == "dp" and usage.model == "fb" and usage.llm_calls == 3


async def test_complete_keeps_token_counts_from_provider() -> None:
    reported = Usage(input_tokens=5, output_tokens=2, llm_calls=1, model="m", provider="fake")
    provider = FakeProvider(sequence(FakeReply(chunks=["x"], model="m", usage=reported)))
    _, usage = await client_for(provider).complete(prompt(), OPTIONS, deadline=far())
    assert (usage.input_tokens, usage.output_tokens) == (5, 2)


async def test_deadline_exceeded() -> None:
    provider = FakeProvider(sequence(FakeReply(chunks=["a"])))
    stale = client_for(provider, clock=lambda: 100.0)
    with pytest.raises(DeadlineExceeded):
        await collect(stale.stream(prompt(), OPTIONS, deadline=50.0))
    assert len(provider.calls) == 0

    slow = FakeProvider(sequence(FakeReply(chunks=["a"], delay_s=0.5)))
    real = client_for(slow, first=5.0)
    soon = asyncio.get_running_loop().time() + 0.05
    with pytest.raises(DeadlineExceeded):
        await collect(real.stream(prompt(), OPTIONS, deadline=soon))


async def test_aclose_closes_provider_stream() -> None:
    provider = FakeProvider(sequence(FakeReply(chunks=["a", "b", "c"], delay_s=0.01)))
    stream = client_for(provider).stream(prompt(), OPTIONS, deadline=far())
    assert await stream.__anext__() == "a"
    await stream.aclose()
    assert provider.closed == 1


def test_merge_usage() -> None:
    primary = Usage(10, 2, 0, 1, 1, "m", "gemini")
    other = Usage(5, 1, 0, 0, 1, "x", "groq")
    assert merge_usage(primary, other) == Usage(15, 3, 0, 1, 2, "m", "gemini")
    assert merge_usage(primary) == primary
