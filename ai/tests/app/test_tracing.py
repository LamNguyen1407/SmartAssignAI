import pytest
from conftest import make_settings
from langfuse import Langfuse
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SpanExporter, SpanExportResult

from app.tracing import LangfuseTracer, NoopTracer, build_tracer
from pipelines.llm.types import Usage


def test_noop_tracer_has_no_trace_id_and_accepts_every_call() -> None:
    with NoopTracer().answer_trace("req-12345678", "a" * 16) as handle:
        with handle.span("generate"):
            handle.generation("answer", "m", Usage(llm_calls=1))
            handle.event("code_block_replaced", {"lines": 3})
        assert handle.trace_id is None
    assert NoopTracer().score_feedback("0" * 32, True) is False
    NoopTracer().flush()


def test_noop_task_trace_has_no_trace_id() -> None:
    with NoopTracer().task_trace("x", "r", "u") as handle:
        handle.generation("review", "m", Usage(llm_calls=1))
        assert handle.trace_id is None


def test_build_tracer_without_keys_is_noop() -> None:
    assert isinstance(build_tracer(make_settings()), NoopTracer)


def test_disabled_langfuse_runs_every_call_without_error_and_has_no_trace_id() -> None:
    settings = make_settings(
        langfuse_public_key="pk-lf-test-disabled",
        langfuse_secret_key="sk-lf-test-disabled",
        langfuse_base_url="http://127.0.0.1:1",
    )
    tracer = LangfuseTracer(settings, tracing_enabled=False)
    with tracer.answer_trace("req-12345678", "a" * 16) as handle:
        with handle.span("generate"):
            handle.generation(
                "answer", "m", Usage(input_tokens=1, output_tokens=2, llm_calls=1, model="m")
            )
            handle.event("code_block_replaced", {"reason": "too_long", "lines": 12})
        assert handle.trace_id is None
    with tracer.task_trace("assessment_review", "req-12345678", "a" * 16) as handle:
        handle.event("review_verified", {"dropped": 0})
        assert handle.trace_id is None
    assert tracer.score_feedback("0af7651916cd43dd8448eb211c80319c", False) is True
    tracer.flush()


def recording_tracer(key: str) -> tuple[LangfuseTracer, list]:
    exported: list = []

    class Memory(SpanExporter):
        def export(self, spans):  # type: ignore[no-untyped-def]
            exported.extend(spans)
            return SpanExportResult.SUCCESS

    client = Langfuse(
        public_key=f"pk-lf-test-{key}",
        secret_key=f"sk-lf-test-{key}",
        base_url="http://127.0.0.1:1",
        tracer_provider=TracerProvider(),
        span_exporter=Memory(),
    )
    return LangfuseTracer(make_settings(), client=client), exported


def test_task_trace_is_named_after_the_task() -> None:
    tracer, exported = recording_tracer("task-trace")
    with tracer.task_trace("assessment_review", "req-12345678", "a" * 16) as handle:
        assert handle.trace_id is not None
    tracer.flush()
    [span] = exported
    assert span.name == "assessment_review"
    attributes = dict(span.attributes or {})
    assert attributes["user.id"] == "a" * 16
    assert attributes["langfuse.trace.name"] == "assessment_review"
    assert "req-12345678" in str(attributes["langfuse.trace.metadata.requestId"])


def test_failed_task_trace_keeps_only_the_error_type() -> None:
    tracer, exported = recording_tracer("task-error")
    secret = "NOI-DUNG-BAI-NOP"
    error = RuntimeError(secret)
    with (
        pytest.raises(RuntimeError) as caught,
        tracer.task_trace("assessment_review", "req-12345678", "a" * 16),
    ):
        raise error
    assert caught.value is error
    tracer.flush()
    [span] = exported
    assert secret not in span.to_json() and span.events == ()
    assert dict(span.attributes or {})["langfuse.observation.status_message"] == "RuntimeError"


def test_failed_inner_span_keeps_only_the_error_type() -> None:
    tracer, exported = recording_tracer("inner-error")
    secret = "cau hoi bi mat"
    error = ValueError(secret)
    with (
        pytest.raises(ValueError) as caught,
        tracer.answer_trace("req-12345678", "a" * 16) as handle,
        handle.span("generate"),
    ):
        raise error
    assert caught.value is error
    tracer.flush()
    assert [span.name for span in exported] == ["generate", "answer"]
    for span in exported:
        assert secret not in span.to_json() and span.events == ()
        attributes = dict(span.attributes or {})
        assert attributes["langfuse.observation.level"] == "ERROR"
        assert attributes["langfuse.observation.status_message"] == "ValueError"
