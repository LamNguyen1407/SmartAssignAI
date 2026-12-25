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


def test_retrieval_settings() -> None:
    s = load_settings(ENV)
    assert (s.retrieval_branch_k, s.retrieval_num_candidates, s.retrieval_rrf_k) == (20, 100, 60)
    assert (s.retrieval_top_k, s.retrieval_context_token_budget) == (8, 4000)
    changed = load_settings(
        {
            **ENV,
            "RETRIEVAL_BRANCH_K": "30",
            "RETRIEVAL_NUM_CANDIDATES": "200",
            "RETRIEVAL_RRF_K": "10",
            "RETRIEVAL_TOP_K": "12",
            "RETRIEVAL_CONTEXT_TOKEN_BUDGET": "5000",
        }
    )
    assert changed.retrieval_branch_k == 30 and changed.retrieval_num_candidates == 200
    assert changed.retrieval_rrf_k == 10 and changed.retrieval_top_k == 12
    assert changed.retrieval_context_token_budget == 5000
    for bad in ("abc", "0"):
        with pytest.raises(SettingsError, match="RETRIEVAL_TOP_K"):
            load_settings({**ENV, "RETRIEVAL_TOP_K": bad})


def test_aux_thinking() -> None:
    assert load_settings(ENV).aux_thinking == "low"
    assert load_settings({**ENV, "AUX_THINKING": "minimal"}).aux_thinking == "minimal"
    with pytest.raises(SettingsError, match="AUX_THINKING"):
        load_settings({**ENV, "AUX_THINKING": "none"})


def test_rewrite_settings() -> None:
    s = load_settings(ENV)
    assert (s.rewrite_deadline_s, s.rewrite_max_tokens, s.rewrite_keep_turns) == (8.0, 1024, 4)
    assert s.retrieval_change_log_max_tokens == 600
    changed = load_settings(
        {
            **ENV,
            "REWRITE_DEADLINE_S": "2.5",
            "REWRITE_MAX_TOKENS": "256",
            "REWRITE_KEEP_TURNS": "2",
            "RETRIEVAL_CHANGE_LOG_MAX_TOKENS": "100",
        }
    )
    assert (changed.rewrite_deadline_s, changed.rewrite_max_tokens) == (2.5, 256)
    assert (changed.rewrite_keep_turns, changed.retrieval_change_log_max_tokens) == (2, 100)
    with pytest.raises(SettingsError, match="REWRITE_KEEP_TURNS"):
        load_settings({**ENV, "REWRITE_KEEP_TURNS": "0"})


def test_gray_review_settings() -> None:
    s = load_settings(ENV)
    assert (s.gray_review_enabled, s.gray_min_lines) == (True, 3)
    assert (s.gray_review_timeout_s, s.gray_review_max_tokens) == (6.0, 1024)
    changed = load_settings(
        {
            **ENV,
            "GRAY_MIN_LINES": "5",
            "GRAY_REVIEW_TIMEOUT_S": "2.5",
            "GRAY_REVIEW_MAX_TOKENS": "256",
        }
    )
    assert (changed.gray_min_lines, changed.gray_review_timeout_s) == (5, 2.5)
    assert changed.gray_review_max_tokens == 256
    for text, expected in (
        ("FALSE", False),
        ("0", False),
        ("True", True),
        ("1", True),
        (" ", True),
    ):
        assert load_settings({**ENV, "GRAY_REVIEW_ENABLED": text}).gray_review_enabled is expected
    for name, bad in (("GRAY_MIN_LINES", "0"), ("GRAY_REVIEW_ENABLED", "maybe")):
        with pytest.raises(SettingsError, match=name):
            load_settings({**ENV, name: bad})


def test_faq_settings() -> None:
    s = load_settings(ENV)
    assert (s.faq_prompt_max_tokens, s.fake_llm_min_coverage) == (6000, 0.0)
    assert load_settings({**ENV, "FAQ_PROMPT_MAX_TOKENS": "900"}).faq_prompt_max_tokens == 900
    assert load_settings({**ENV, "FAKE_LLM_MIN_COVERAGE": ""}).fake_llm_min_coverage == 0.0
    assert load_settings({**ENV, "FAKE_LLM_MIN_COVERAGE": "0.6"}).fake_llm_min_coverage == 0.6
    assert load_settings({**ENV, "FAKE_LLM_MIN_COVERAGE": "1"}).fake_llm_min_coverage == 1.0
    for bad in ("1.5", "0", "x"):
        with pytest.raises(SettingsError, match="FAKE_LLM_MIN_COVERAGE") as exc:
            load_settings({**ENV, "FAKE_LLM_MIN_COVERAGE": bad})
        assert bad not in str(exc.value).replace("(phải > 0)", "")


def test_version_diff_settings() -> None:
    s = load_settings(ENV)
    assert (s.diff_title_cutoff, s.diff_max_sections) == (0.8, 40)
    assert (s.diff_max_section_chars, s.change_summary_max_chars) == (6000, 2000)
    assert load_settings({**ENV, "DIFF_TITLE_CUTOFF": "0.9"}).diff_title_cutoff == 0.9
    for name, bad in (("DIFF_MAX_SECTIONS", "0"), ("DIFF_TITLE_CUTOFF", "1.5")):
        with pytest.raises(SettingsError, match=name):
            load_settings({**ENV, name: bad})


def test_assessment_settings() -> None:
    s = load_settings(ENV)
    assert (s.assessment_llm_enabled, s.submit_file_max_bytes) == (True, 262_144)
    changed = load_settings(
        {**ENV, "ASSESSMENT_LLM_ENABLED": "false", "SUBMIT_FILE_MAX_BYTES": "1000"}
    )
    assert (changed.assessment_llm_enabled, changed.submit_file_max_bytes) == (False, 1000)
    for name, bad in (("ASSESSMENT_LLM_ENABLED", "maybe"), ("SUBMIT_FILE_MAX_BYTES", "0")):
        with pytest.raises(SettingsError, match=name):
            load_settings({**ENV, name: bad})


def test_review_settings() -> None:
    s = load_settings(ENV)
    assert s.review_model_primary == "gemini:gemini-3.5-flash-lite"
    assert s.review_model_fallback == "groq:openai/gpt-oss-120b"
    assert (s.review_max_code_lines, s.review_max_prompt_tokens) == (800, 5000)
    assert (s.review_max_output_tokens, s.review_deadline_s) == (2048, 120.0)
    changed = load_settings(
        {
            **ENV,
            "REVIEW_MODEL_PRIMARY": "groq:a",
            "REVIEW_MODEL_FALLBACK": "gemini:b",
            "REVIEW_MAX_CODE_LINES": "10",
            "REVIEW_MAX_PROMPT_TOKENS": "20",
            "REVIEW_MAX_OUTPUT_TOKENS": "30",
            "REVIEW_DEADLINE_S": "40",
        }
    )
    assert (changed.review_model_primary, changed.review_model_fallback) == ("groq:a", "gemini:b")
    assert (changed.review_max_code_lines, changed.review_max_prompt_tokens) == (10, 20)
    assert (changed.review_max_output_tokens, changed.review_deadline_s) == (30, 40.0)
    for name, bad in (("REVIEW_MODEL_PRIMARY", "khongdau"), ("REVIEW_MAX_CODE_LINES", "0")):
        with pytest.raises(SettingsError, match=name):
            load_settings({**ENV, name: bad})


def test_review_shows_no_line_that_nestjs_did_not_check() -> None:
    limit = load_settings({**ENV, "REVIEW_MAX_CODE_LINES": "10000"}).review_max_code_lines
    assert limit == 10_000
    with pytest.raises(SettingsError, match="REVIEW_MAX_CODE_LINES"):
        load_settings({**ENV, "REVIEW_MAX_CODE_LINES": "10001"})


def test_review_must_end_inside_the_lease() -> None:
    lease = {**ENV, "INGEST_LEASE_S": "300"}
    assert load_settings({**lease, "REVIEW_DEADLINE_S": "240"}).review_deadline_s == 240
    for deadline in ("241", "280"):
        with pytest.raises(SettingsError, match="REVIEW_DEADLINE_S"):
            load_settings({**lease, "REVIEW_DEADLINE_S": deadline})


def test_groq_review_route_needs_the_key() -> None:
    env = {k: v for k, v in ENV.items() if k != "LLM_PROVIDER"}
    routes = {"GEMINI_API_KEY": "k", "AUX_MODEL_FALLBACK": "gemini:m"}
    with pytest.raises(SettingsError, match="GROQ_API_KEY"):
        load_settings({**env, **routes})
    load_settings({**env, **routes, "REVIEW_MODEL_FALLBACK": "gemini:m"})


def test_improvement_draft_settings() -> None:
    s = load_settings(ENV)
    assert (s.improvement_draft_deadline_s, s.improvement_draft_max_tokens) == (60.0, 2048)
    changed = load_settings(
        {**ENV, "IMPROVEMENT_DRAFT_DEADLINE_S": "30", "IMPROVEMENT_DRAFT_MAX_TOKENS": "512"}
    )
    assert changed.improvement_draft_deadline_s == 30.0
    assert changed.improvement_draft_max_tokens == 512
    for name in ("IMPROVEMENT_DRAFT_DEADLINE_S", "IMPROVEMENT_DRAFT_MAX_TOKENS"):
        with pytest.raises(SettingsError, match=name):
            load_settings({**ENV, name: "nhiều"})
