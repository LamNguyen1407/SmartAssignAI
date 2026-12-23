from conftest import make_settings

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
    assert tracer.score_feedback("0af7651916cd43dd8448eb211c80319c", False) is True
    tracer.flush()
