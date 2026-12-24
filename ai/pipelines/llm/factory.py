"""Dựng `LlmClient` từ cấu hình: route `provider:model`, provider thật hoặc giả (C1, C13, C15)."""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace

from google import genai
from google.genai import types
from groq import AsyncGroq

from app.settings import Settings, SettingsError
from pipelines.llm.client import LlmClient
from pipelines.llm.fake import FakeProvider, FakeReply
from pipelines.llm.fake_script import make_fake_script
from pipelines.llm.gemini import GeminiProvider
from pipelines.llm.groq import GroqProvider
from pipelines.llm.types import LlmProvider, ModelRoute, Prompt, parse_model_route
from pipelines.review.fake_reply import fake_review_reply


@dataclass(frozen=True)
class LlmClients:
    answer: LlmClient
    aux: LlmClient
    review: LlmClient


def _real_providers(
    routes: Sequence[ModelRoute], gemini_api_key: str | None, groq_api_key: str | None
) -> dict[str, LlmProvider]:
    providers: dict[str, LlmProvider] = {}
    for route in routes:
        if route.provider in providers:
            continue
        if route.provider == "gemini":
            if gemini_api_key is None:
                raise SettingsError("GEMINI_API_KEY (thiếu)")
            client = genai.Client(
                api_key=gemini_api_key,
                http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1)),
            )
            providers["gemini"] = GeminiProvider(client)
        elif route.provider == "groq":
            if groq_api_key is None:
                raise SettingsError("GROQ_API_KEY (thiếu)")
            providers["groq"] = GroqProvider(AsyncGroq(api_key=groq_api_key, max_retries=0))
        else:
            raise SettingsError(f"provider không hỗ trợ: {route.provider}")
    return providers


def build_llm_client(
    routes: Sequence[ModelRoute],
    *,
    gemini_api_key: str | None,
    groq_api_key: str | None,
    first_token_timeout_s: float,
    idle_timeout_s: float,
    groq_max_input_tokens: int | None = None,
    fake_script: Callable[[str, Prompt], FakeReply] | None = None,
    chars_per_token: float = 3.0,
) -> LlmClient:
    providers: Mapping[str, LlmProvider]
    if fake_script is not None:
        providers = {"fake": FakeProvider(fake_script)}
    else:
        providers = _real_providers(routes, gemini_api_key, groq_api_key)
    return _assemble(
        providers, routes, groq_max_input_tokens, first_token_timeout_s, idle_timeout_s,
        chars_per_token,
    )  # fmt: skip


def _assemble(
    providers: Mapping[str, LlmProvider],
    routes: Sequence[ModelRoute],
    groq_max_input_tokens: int | None,
    first_token_timeout_s: float,
    idle_timeout_s: float,
    chars_per_token: float,
) -> LlmClient:
    limited = [
        replace(r, max_input_tokens=groq_max_input_tokens) if r.provider == "groq" else r
        for r in routes
    ]
    return LlmClient(
        providers,
        limited,
        first_token_timeout_s=first_token_timeout_s,
        idle_timeout_s=idle_timeout_s,
        chars_per_token=chars_per_token,
    )


def build_llm_clients(settings: Settings) -> LlmClients:
    timeouts = (settings.llm_first_token_timeout_s, settings.llm_idle_timeout_s)
    cpt = settings.token_chars_per_token
    if settings.llm_provider == "fake":
        script = make_fake_script(
            settings.fake_llm_chunk_delay_ms / 1000, min_coverage=settings.fake_llm_min_coverage
        )
        provider = FakeProvider(script)
        return LlmClients(
            answer=_assemble(
                {"fake": provider}, [ModelRoute("fake", "answer")], None, *timeouts, cpt
            ),
            aux=_assemble({"fake": provider}, [ModelRoute("fake", "aux")], None, *timeouts, cpt),
            review=_assemble(
                {"fake": FakeProvider(fake_review_reply)},
                [ModelRoute("fake", "review")],
                None,
                *timeouts,
                cpt,
            ),
        )
    answer_routes = [
        parse_model_route(settings.answer_model_primary),
        parse_model_route(settings.answer_model_fallback),
    ]
    aux_routes = [
        parse_model_route(settings.aux_model_primary),
        parse_model_route(settings.aux_model_fallback),
    ]
    review_routes = [
        parse_model_route(settings.review_model_primary),
        parse_model_route(settings.review_model_fallback),
    ]

    def make(routes: list[ModelRoute]) -> LlmClient:
        return build_llm_client(
            routes,
            gemini_api_key=settings.gemini_api_key,
            groq_api_key=settings.groq_api_key,
            first_token_timeout_s=timeouts[0],
            idle_timeout_s=timeouts[1],
            groq_max_input_tokens=settings.groq_max_input_tokens,
            chars_per_token=cpt,
        )

    return LlmClients(answer=make(answer_routes), aux=make(aux_routes), review=make(review_routes))
