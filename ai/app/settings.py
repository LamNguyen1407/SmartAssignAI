"""Cấu hình của `ai-api` và `ai-worker`, đọc từ biến môi trường."""

import os
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field

from pipelines.llm.types import parse_model_route
from pipelines.readers.types import ReaderLimits


class SettingsError(ValueError):
    """Message chỉ liệt kê tên biến, không bao giờ có giá trị."""


@dataclass(frozen=True)
class Settings:
    service_token: str
    mongodb_uri: str
    mongodb_db: str
    gridfs_bucket: str = "documents"
    llm_provider: str = "real"
    gemini_api_key: str | None = None
    groq_api_key: str | None = None
    answer_model_primary: str = "gemini:gemini-3.5-flash-lite"
    answer_model_fallback: str = "gemini:gemini-3.6-flash"
    aux_model_primary: str = "gemini:gemini-3.5-flash-lite"
    aux_model_fallback: str = "groq:openai/gpt-oss-20b"
    llm_thinking: str = "low"
    aux_thinking: str = "low"
    llm_temperature: float = 0.0
    max_answer_tokens: int = 2048
    groq_max_input_tokens: int = 6000
    llm_first_token_timeout_s: float = 20.0
    llm_idle_timeout_s: float = 20.0
    answer_deadline_s: float = 90.0
    summary_deadline_s: float = 30.0
    improvement_draft_deadline_s: float = 60.0
    improvement_draft_max_tokens: int = 2048
    rewrite_deadline_s: float = 8.0
    rewrite_max_tokens: int = 1024
    rewrite_keep_turns: int = 4
    gray_review_enabled: bool = True
    gray_min_lines: int = 3
    gray_review_timeout_s: float = 6.0
    gray_review_max_tokens: int = 1024
    citation_min_ratio: float = 0.9
    history_token_budget: int = 2000
    history_keep_turns: int = 4
    faq_prompt_max_tokens: int = 6000
    diff_title_cutoff: float = 0.8
    diff_max_sections: int = 40
    diff_max_section_chars: int = 6000
    change_summary_max_chars: int = 2000
    fake_llm_chunk_delay_ms: int = 30
    fake_llm_min_coverage: float = 0.0
    langfuse_public_key: str | None = None
    langfuse_secret_key: str | None = None
    langfuse_base_url: str | None = None
    embedding_model: str = "gemini-embedding-2"
    embed_batch_size: int = 16
    embed_timeout_s: float = 30.0
    embed_retry_backoff_s: float = 2.0
    embed_batch_interval_s: float = 1.0
    reader_limits: ReaderLimits = field(default_factory=ReaderLimits)
    spec_max_bytes: int = 10_485_760
    chunk_max_chars: int = 2400
    token_chars_per_token: float = 3.0
    full_context_token_budget: int = 60_000
    retrieval_branch_k: int = 20
    retrieval_num_candidates: int = 100
    retrieval_rrf_k: int = 60
    retrieval_top_k: int = 8
    retrieval_context_token_budget: int = 4000
    retrieval_change_log_max_tokens: int = 600
    ingest_lease_s: int = 300
    ingest_max_attempts: int = 3
    worker_poll_s: float = 1.0
    assessment_llm_enabled: bool = True
    submit_file_max_bytes: int = 262_144
    review_model_primary: str = "gemini:gemini-3.5-flash-lite"
    review_model_fallback: str = "groq:openai/gpt-oss-120b"
    review_max_code_lines: int = 800
    review_max_prompt_tokens: int = 5000
    review_max_output_tokens: int = 2048
    review_deadline_s: float = 120.0
    log_level: str = "INFO"


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    source = os.environ if env is None else env
    problems: list[str] = []

    def raw(name: str) -> str | None:
        value = source.get(name)
        if value is None:
            return None
        value = value.strip()
        return value or None

    def required(name: str) -> str:
        value = raw(name)
        if value is None:
            problems.append(f"{name} (thiếu)")
            return ""
        return value

    def number[T: (int, float)](name: str, default: T, cast: Callable[[str], T]) -> T:
        value = raw(name)
        if value is None:
            return default
        try:
            parsed = cast(value)
        except ValueError:
            problems.append(f"{name} (không phải số)")
            return default
        if parsed <= 0:
            problems.append(f"{name} (phải > 0)")
            return default
        return parsed

    def flag(name: str) -> bool:
        value = (raw(name) or "true").lower()
        if value not in ("true", "1", "false", "0"):
            problems.append(f"{name} (phải là true hoặc false)")
        return value in ("true", "1")

    token = required("AI_SERVICE_TOKEN")
    if token and len(token) < 32:
        problems.append("AI_SERVICE_TOKEN (ngắn hơn 32 ký tự)")
    uri = required("MONGODB_URI")
    db = required("MONGODB_DB")
    provider = raw("LLM_PROVIDER") or "real"
    if provider not in ("real", "fake"):
        problems.append("LLM_PROVIDER (phải là real hoặc fake)")
    key = raw("GEMINI_API_KEY")
    if provider == "real" and key is None:
        problems.append("GEMINI_API_KEY (thiếu khi LLM_PROVIDER=real)")

    routes = {
        "ANSWER_MODEL_PRIMARY": raw("ANSWER_MODEL_PRIMARY") or "gemini:gemini-3.5-flash-lite",
        "ANSWER_MODEL_FALLBACK": raw("ANSWER_MODEL_FALLBACK") or "gemini:gemini-3.6-flash",
        "AUX_MODEL_PRIMARY": raw("AUX_MODEL_PRIMARY") or "gemini:gemini-3.5-flash-lite",
        "AUX_MODEL_FALLBACK": raw("AUX_MODEL_FALLBACK") or "groq:openai/gpt-oss-20b",
        "REVIEW_MODEL_PRIMARY": raw("REVIEW_MODEL_PRIMARY") or "gemini:gemini-3.5-flash-lite",
        "REVIEW_MODEL_FALLBACK": raw("REVIEW_MODEL_FALLBACK") or "groq:openai/gpt-oss-120b",
    }
    providers_used: set[str] = set()
    for name, value in routes.items():
        try:
            providers_used.add(parse_model_route(value).provider)
        except ValueError:
            problems.append(f"{name} (phải có dạng provider:model)")
    groq_key = raw("GROQ_API_KEY")
    if provider == "real" and "groq" in providers_used and groq_key is None:
        problems.append("GROQ_API_KEY (thiếu khi một route dùng groq)")
    thinking = {name: raw(name) or "low" for name in ("LLM_THINKING", "AUX_THINKING")}
    for name, value in thinking.items():
        if value not in ("minimal", "low", "medium", "high"):
            problems.append(f"{name} (phải là minimal, low, medium hoặc high)")
    gray_review_enabled = flag("GRAY_REVIEW_ENABLED")
    assessment_llm_enabled = flag("ASSESSMENT_LLM_ENABLED")
    temperature = raw("LLM_TEMPERATURE")
    temperature_value = 0.0
    if temperature is not None:
        try:
            temperature_value = float(temperature)
        except ValueError:
            problems.append("LLM_TEMPERATURE (không phải số)")
        else:
            if not 0 <= temperature_value <= 2:
                problems.append("LLM_TEMPERATURE (phải trong khoảng 0 đến 2)")

    defaults = ReaderLimits()
    reader_limits = ReaderLimits(
        max_units=number("READER_MAX_UNITS", defaults.max_units, int),
        max_chars=number("READER_MAX_CHARS", defaults.max_chars, int),
        docx_max_uncompressed_bytes=number(
            "DOCX_MAX_UNCOMPRESSED_BYTES", defaults.docx_max_uncompressed_bytes, int
        ),
        docx_max_entries=number("DOCX_MAX_ENTRIES", defaults.docx_max_entries, int),
        timeout_s=number("READER_TIMEOUT_S", defaults.timeout_s, float),
        max_memory_mb=number("READER_MAX_MEMORY_MB", defaults.max_memory_mb or 1024, int),
    )
    fake_min_coverage = number("FAKE_LLM_MIN_COVERAGE", 0.0, float)
    if fake_min_coverage > 1:
        problems.append("FAKE_LLM_MIN_COVERAGE (phải ≤ 1)")
    diff_title_cutoff = number("DIFF_TITLE_CUTOFF", 0.8, float)
    if diff_title_cutoff > 1:
        problems.append("DIFF_TITLE_CUTOFF (phải ≤ 1)")

    embed_timeout = number("EMBED_TIMEOUT_S", 30.0, float)
    backoff = number("EMBED_RETRY_BACKOFF_S", 2.0, float)
    lease = number("INGEST_LEASE_S", 300, int)
    if lease <= reader_limits.timeout_s + 2 * embed_timeout + backoff:
        problems.append(
            "INGEST_LEASE_S (phải lớn hơn READER_TIMEOUT_S + 2 × EMBED_TIMEOUT_S "
            "+ EMBED_RETRY_BACKOFF_S)"
        )
    review_deadline = number("REVIEW_DEADLINE_S", 120.0, float)
    if review_deadline + 60 > lease:
        problems.append("REVIEW_DEADLINE_S (cộng 60 giây phải không quá INGEST_LEASE_S)")
    review_max_code_lines = number("REVIEW_MAX_CODE_LINES", 800, int)
    # NestJS chỉ tìm danh tính trong ngần ấy dòng đầu của mỗi file (`pii-lines.ts`)
    if review_max_code_lines > 10_000:
        problems.append("REVIEW_MAX_CODE_LINES (phải ≤ 10000)")

    settings = Settings(
        service_token=token,
        mongodb_uri=uri,
        mongodb_db=db,
        gridfs_bucket=raw("GRIDFS_BUCKET") or "documents",
        llm_provider=provider,
        gemini_api_key=key,
        groq_api_key=groq_key,
        answer_model_primary=routes["ANSWER_MODEL_PRIMARY"],
        answer_model_fallback=routes["ANSWER_MODEL_FALLBACK"],
        aux_model_primary=routes["AUX_MODEL_PRIMARY"],
        aux_model_fallback=routes["AUX_MODEL_FALLBACK"],
        llm_thinking=thinking["LLM_THINKING"],
        aux_thinking=thinking["AUX_THINKING"],
        llm_temperature=temperature_value,
        max_answer_tokens=number("MAX_ANSWER_TOKENS", 2048, int),
        groq_max_input_tokens=number("GROQ_MAX_INPUT_TOKENS", 6000, int),
        llm_first_token_timeout_s=number("LLM_FIRST_TOKEN_TIMEOUT_S", 20.0, float),
        llm_idle_timeout_s=number("LLM_IDLE_TIMEOUT_S", 20.0, float),
        answer_deadline_s=number("ANSWER_DEADLINE_S", 90.0, float),
        summary_deadline_s=number("SUMMARY_DEADLINE_S", 30.0, float),
        improvement_draft_deadline_s=number("IMPROVEMENT_DRAFT_DEADLINE_S", 60.0, float),
        improvement_draft_max_tokens=number("IMPROVEMENT_DRAFT_MAX_TOKENS", 2048, int),
        rewrite_deadline_s=number("REWRITE_DEADLINE_S", 8.0, float),
        rewrite_max_tokens=number("REWRITE_MAX_TOKENS", 1024, int),
        rewrite_keep_turns=number("REWRITE_KEEP_TURNS", 4, int),
        gray_review_enabled=gray_review_enabled,
        gray_min_lines=number("GRAY_MIN_LINES", 3, int),
        gray_review_timeout_s=number("GRAY_REVIEW_TIMEOUT_S", 6.0, float),
        gray_review_max_tokens=number("GRAY_REVIEW_MAX_TOKENS", 1024, int),
        citation_min_ratio=number("CITATION_MIN_RATIO", 0.9, float),
        history_token_budget=number("HISTORY_TOKEN_BUDGET", 2000, int),
        history_keep_turns=number("HISTORY_KEEP_TURNS", 4, int),
        faq_prompt_max_tokens=number("FAQ_PROMPT_MAX_TOKENS", 6000, int),
        diff_title_cutoff=diff_title_cutoff,
        diff_max_sections=number("DIFF_MAX_SECTIONS", 40, int),
        diff_max_section_chars=number("DIFF_MAX_SECTION_CHARS", 6000, int),
        change_summary_max_chars=number("CHANGE_SUMMARY_MAX_CHARS", 2000, int),
        fake_llm_chunk_delay_ms=number("FAKE_LLM_CHUNK_DELAY_MS", 30, int),
        fake_llm_min_coverage=fake_min_coverage,
        langfuse_public_key=raw("LANGFUSE_PUBLIC_KEY"),
        langfuse_secret_key=raw("LANGFUSE_SECRET_KEY"),
        langfuse_base_url=raw("LANGFUSE_BASE_URL"),
        embedding_model=raw("EMBEDDING_MODEL") or "gemini-embedding-2",
        embed_batch_size=number("EMBED_BATCH_SIZE", 16, int),
        embed_timeout_s=embed_timeout,
        embed_retry_backoff_s=backoff,
        embed_batch_interval_s=number("EMBED_BATCH_INTERVAL_S", 1.0, float),
        reader_limits=reader_limits,
        spec_max_bytes=number("SPEC_MAX_BYTES", 10_485_760, int),
        chunk_max_chars=number("CHUNK_MAX_CHARS", 2400, int),
        token_chars_per_token=number("TOKEN_CHARS_PER_TOKEN", 3.0, float),
        full_context_token_budget=number("FULL_CONTEXT_TOKEN_BUDGET", 60_000, int),
        retrieval_branch_k=number("RETRIEVAL_BRANCH_K", 20, int),
        retrieval_num_candidates=number("RETRIEVAL_NUM_CANDIDATES", 100, int),
        retrieval_rrf_k=number("RETRIEVAL_RRF_K", 60, int),
        retrieval_top_k=number("RETRIEVAL_TOP_K", 8, int),
        retrieval_context_token_budget=number("RETRIEVAL_CONTEXT_TOKEN_BUDGET", 4000, int),
        retrieval_change_log_max_tokens=number("RETRIEVAL_CHANGE_LOG_MAX_TOKENS", 600, int),
        ingest_lease_s=lease,
        ingest_max_attempts=number("INGEST_MAX_ATTEMPTS", 3, int),
        worker_poll_s=number("WORKER_POLL_S", 1.0, float),
        assessment_llm_enabled=assessment_llm_enabled,
        submit_file_max_bytes=number("SUBMIT_FILE_MAX_BYTES", 262_144, int),
        review_model_primary=routes["REVIEW_MODEL_PRIMARY"],
        review_model_fallback=routes["REVIEW_MODEL_FALLBACK"],
        review_max_code_lines=review_max_code_lines,
        review_max_prompt_tokens=number("REVIEW_MAX_PROMPT_TOKENS", 5000, int),
        review_max_output_tokens=number("REVIEW_MAX_OUTPUT_TOKENS", 2048, int),
        review_deadline_s=review_deadline,
        log_level=(raw("LOG_LEVEL") or "INFO").upper(),
    )
    if problems:
        raise SettingsError("Cấu hình sai: " + "; ".join(problems))
    return settings
