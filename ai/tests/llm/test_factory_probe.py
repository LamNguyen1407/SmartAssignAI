import pytest
from conftest import BASE_ENV

from app.llm_probe import ProbeRow, fits_spec, format_probe_rows, probe
from app.settings import SettingsError, load_settings
from pipelines.llm.errors import ProviderError
from pipelines.llm.factory import build_llm_clients
from pipelines.llm.fake import FakeProvider, FakeReply
from pipelines.llm.types import GenerationOptions, ModelRoute, Prompt

REAL_ENV = {k: v for k, v in BASE_ENV.items() if k != "LLM_PROVIDER"} | {"GEMINI_API_KEY": "k"}


def test_groq_route_without_key_names_the_variable() -> None:
    with pytest.raises(SettingsError, match="GROQ_API_KEY"):
        load_settings(REAL_ENV)  # dự phòng của bước phụ mặc định là groq
    assert load_settings({**REAL_ENV, "GROQ_API_KEY": "g"}).groq_api_key == "g"


def test_fake_provider_needs_no_keys_and_defaults_follow_c1() -> None:
    settings = load_settings(BASE_ENV)
    assert settings.groq_api_key is None
    assert settings.answer_model_primary == "gemini:gemini-3.5-flash-lite"
    assert settings.answer_model_fallback == "gemini:gemini-3.6-flash"
    assert settings.aux_model_fallback == "groq:openai/gpt-oss-20b"
    assert settings.llm_thinking == "low" and settings.llm_temperature == 0
    assert settings.max_answer_tokens == 2048 and settings.groq_max_input_tokens == 6000


def test_bad_model_and_thinking_are_reported_by_name() -> None:
    with pytest.raises(SettingsError) as info:
        load_settings({**BASE_ENV, "ANSWER_MODEL_PRIMARY": "khongdau", "LLM_THINKING": "x"})
    assert "ANSWER_MODEL_PRIMARY" in str(info.value) and "LLM_THINKING" in str(info.value)
    medium = load_settings({**BASE_ENV, "LLM_THINKING": "medium"})
    assert medium.llm_thinking == "medium"


def test_thinking_setting_flows_into_generation_options() -> None:
    settings = load_settings({**BASE_ENV, "LLM_THINKING": "medium"})
    options = GenerationOptions(
        max_output_tokens=settings.max_answer_tokens,
        temperature=settings.llm_temperature,
        thinking=settings.llm_thinking,  # type: ignore[arg-type]
    )
    assert options.thinking == "medium" and options.temperature == 0


def test_real_clients_attach_input_limit_to_groq_routes_only() -> None:
    settings = load_settings({**REAL_ENV, "GROQ_API_KEY": "g"})
    clients = build_llm_clients(settings)
    assert [(r.provider, r.max_input_tokens) for r in clients.answer._routes] == [
        ("gemini", None),
        ("gemini", None),
    ]
    assert [(r.provider, r.max_input_tokens) for r in clients.aux._routes] == [
        ("gemini", None),
        ("groq", 6000),
    ]
    assert [(r.provider, r.model, r.max_input_tokens) for r in clients.review._routes] == [
        ("gemini", "gemini-3.5-flash-lite", None),
        ("groq", "openai/gpt-oss-120b", 6000),
    ]


def test_fake_clients_share_one_provider_with_routes_by_name() -> None:
    clients = build_llm_clients(load_settings(BASE_ENV))
    assert clients.answer._providers["fake"] is clients.aux._providers["fake"]
    assert [r.model for r in clients.answer._routes] == ["answer"]
    assert [r.model for r in clients.aux._routes] == ["aux"]
    assert clients.answer._routes[0].provider == "fake"


def test_fits_spec() -> None:
    groq = ModelRoute("groq", "m", 6000)
    assert fits_spec(groq, 5000) is False
    assert fits_spec(groq, 4000) is True
    assert fits_spec(ModelRoute("gemini", "m"), 50_000) is True
    assert fits_spec(groq, None) is None


def test_format_probe_rows_has_the_documented_columns() -> None:
    rows = [ProbeRow("gemini:a", "a", "a-001", "in=3 out=1", 120, "yes", "ok")]
    table = format_probe_rows(rows)
    header = table.splitlines()[0]
    assert header == (
        "| route | requested | served | usage fields | latencyMs | fitsSpec | result |"
    )
    assert "| gemini:a | a | a-001 | in=3 out=1 | 120 | yes | ok |" in table


class Embedder:
    model = "fake-embedding"

    async def embed(self, texts):
        return [[0.6, 0.8] for _ in texts]


@pytest.mark.anyio
async def test_probe_exit_code_is_one_when_a_route_fails_and_prints_no_secret() -> None:
    good = FakeProvider(lambda model, prompt: FakeReply(chunks=["ok"], model=f"{model}-served"))

    def failing(model: str, prompt: Prompt) -> FakeReply:
        return FakeReply(
            chunks=[], fail_before=ProviderError("fake", "request_rejected", retryable=False)
        )

    bad = FakeProvider(failing)
    routes = [ModelRoute("good", "m1"), ModelRoute("bad", "m2", 6000)]
    text, code = await probe(
        routes, {"good": good, "bad": bad}, Embedder(), spec_tokens=4000, timeout_s=5
    )
    assert code == 1
    assert "m1-served" in text and "yes" in text
    assert "count=2 dims=2" in text
    assert text.count("\n| ") == 2  # hai dòng route

    text_ok, code_ok = await probe(
        [routes[0]], {"good": good}, Embedder(), spec_tokens=None, timeout_s=5
    )
    assert code_ok == 0 and "| - |" in text_ok
