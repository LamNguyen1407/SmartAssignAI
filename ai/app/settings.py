"""Cấu hình của `ai-api` và `ai-worker`, đọc từ biến môi trường."""

import os
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field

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
    ingest_lease_s: int = 300
    ingest_max_attempts: int = 3
    worker_poll_s: float = 1.0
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
    embed_timeout = number("EMBED_TIMEOUT_S", 30.0, float)
    backoff = number("EMBED_RETRY_BACKOFF_S", 2.0, float)
    lease = number("INGEST_LEASE_S", 300, int)
    if lease <= reader_limits.timeout_s + 2 * embed_timeout + backoff:
        problems.append(
            "INGEST_LEASE_S (phải lớn hơn READER_TIMEOUT_S + 2 × EMBED_TIMEOUT_S "
            "+ EMBED_RETRY_BACKOFF_S)"
        )

    settings = Settings(
        service_token=token,
        mongodb_uri=uri,
        mongodb_db=db,
        gridfs_bucket=raw("GRIDFS_BUCKET") or "documents",
        llm_provider=provider,
        gemini_api_key=key,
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
        ingest_lease_s=lease,
        ingest_max_attempts=number("INGEST_MAX_ATTEMPTS", 3, int),
        worker_poll_s=number("WORKER_POLL_S", 1.0, float),
        log_level=(raw("LOG_LEVEL") or "INFO").upper(),
    )
    if problems:
        raise SettingsError("Cấu hình sai: " + "; ".join(problems))
    return settings
