"""Trace của lượt trả lời: Langfuse (SDK 5.3.0) hoặc không làm gì (spike ai-llm L1-L8).

Không đưa văn bản câu hỏi, câu trả lời hay đề vào trace: chỉ `userRef`, `requestId`, tên bước,
model và số token.
"""

from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager
from typing import Protocol

from langfuse import Langfuse, propagate_attributes

from app.settings import Settings
from pipelines.llm.types import Usage


class TraceHandle(Protocol):
    trace_id: str | None

    def span(self, name: str) -> AbstractContextManager[None]: ...

    def generation(self, name: str, model: str, usage: Usage) -> None: ...

    def event(self, name: str, metadata: dict[str, object]) -> None: ...


class Tracer(Protocol):
    def answer_trace(
        self, request_id: str, user_ref: str
    ) -> AbstractContextManager[TraceHandle]: ...

    def flush(self) -> None: ...


class _NoopHandle:
    trace_id: str | None = None

    @contextmanager
    def span(self, name: str) -> Iterator[None]:
        yield

    def generation(self, name: str, model: str, usage: Usage) -> None:
        return None

    def event(self, name: str, metadata: dict[str, object]) -> None:
        return None


class NoopTracer:
    @contextmanager
    def answer_trace(self, request_id: str, user_ref: str) -> Iterator[TraceHandle]:
        yield _NoopHandle()

    def flush(self) -> None:
        return None


class _LangfuseHandle:
    def __init__(self, client: Langfuse) -> None:
        self._client = client
        self.trace_id: str | None = client.get_current_trace_id()

    @contextmanager
    def span(self, name: str) -> Iterator[None]:
        with self._client.start_as_current_observation(as_type="span", name=name):
            yield

    def generation(self, name: str, model: str, usage: Usage) -> None:
        with self._client.start_as_current_observation(
            as_type="generation",
            name=name,
            model=model,
            usage_details={
                "input": usage.input_tokens,
                "output": usage.output_tokens,
                "cache_read_input_tokens": usage.cached_tokens,
                "reasoning": usage.thinking_tokens,
            },
        ):
            pass

    def event(self, name: str, metadata: dict[str, object]) -> None:
        self._client.create_event(name=name, metadata=metadata)


class LangfuseTracer:
    def __init__(self, settings: Settings, *, tracing_enabled: bool = True) -> None:
        self._client = Langfuse(
            public_key=settings.langfuse_public_key,
            secret_key=settings.langfuse_secret_key,
            base_url=settings.langfuse_base_url,
            tracing_enabled=tracing_enabled,
        )

    @contextmanager
    def answer_trace(self, request_id: str, user_ref: str) -> Iterator[TraceHandle]:
        with (
            self._client.start_as_current_observation(as_type="span", name="answer"),
            propagate_attributes(
                user_id=user_ref, trace_name="answer", metadata={"requestId": request_id}
            ),
        ):
            yield _LangfuseHandle(self._client)

    def flush(self) -> None:
        self._client.flush()


def build_tracer(settings: Settings) -> Tracer:
    if settings.langfuse_public_key and settings.langfuse_secret_key:
        return LangfuseTracer(settings)
    return NoopTracer()
