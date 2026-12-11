import pytest

from app.settings import SettingsError, load_settings

ENV = {
    "AI_SERVICE_TOKEN": "s" * 40,
    "MONGODB_URI": "mongodb://secret-host/",
    "MONGODB_DB": "d",
    "LLM_PROVIDER": "fake",
}


def test_missing_required_names_listed_without_values() -> None:
    with pytest.raises(SettingsError) as exc:
        load_settings({"MONGODB_DB": "valueXYZ"})
    msg = str(exc.value)
    assert "AI_SERVICE_TOKEN" in msg and "MONGODB_URI" in msg
    assert "valueXYZ" not in msg


def test_defaults_and_overrides() -> None:
    assert load_settings(ENV).embed_batch_size == 16
    assert load_settings({**ENV, "EMBED_BATCH_SIZE": "8"}).embed_batch_size == 8
    with pytest.raises(SettingsError, match="EMBED_BATCH_SIZE"):
        load_settings({**ENV, "EMBED_BATCH_SIZE": "abc"})
    with pytest.raises(SettingsError, match="AI_SERVICE_TOKEN"):
        load_settings({**ENV, "AI_SERVICE_TOKEN": "short"})
    with pytest.raises(SettingsError) as exc:
        load_settings({**ENV, "INGEST_LEASE_S": "100"})
    assert "INGEST_LEASE_S" in str(exc.value) and "EMBED_TIMEOUT_S" in str(exc.value)
    assert load_settings({**ENV, "EMBED_BATCH_SIZE": " "}).embed_batch_size == 16


def test_gemini_key_required_only_for_real_provider() -> None:
    env = {k: v for k, v in ENV.items() if k != "LLM_PROVIDER"}
    with pytest.raises(SettingsError, match="GEMINI_API_KEY"):
        load_settings(env)
    keys = {"GEMINI_API_KEY": "k", "GROQ_API_KEY": "g"}  # route phụ mặc định dùng groq (C1)
    assert load_settings({**env, **keys}).llm_provider == "real"
    assert load_settings(ENV).gemini_api_key is None
    with pytest.raises(SettingsError, match="LLM_PROVIDER"):
        load_settings({**ENV, "LLM_PROVIDER": "x"})
