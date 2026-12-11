import asyncio
import json
import logging
from collections.abc import Callable

import anyio
import pytest
from answer_fixtures import make_request, sample_doc, sample_pages
from conftest import RecordingTracer, make_settings

from app.logging import JsonFormatter
from pipelines.answer.code_guard import CODE_REPLACEMENT_VI
from pipelines.answer.graph import AnswerDeps, build_answer_graph, run_answer
from pipelines.answer.schemas import EMPTY_ANSWER_VI, FinalEvent, HistoryTurn
from pipelines.kb.store import KbStore
from pipelines.llm.client import LlmClient
from pipelines.llm.errors import ProviderError
from pipelines.llm.factory import LlmClients
from pipelines.llm.fake import FakeProvider, FakeReply
from pipelines.llm.types import ModelRoute, Prompt, Usage

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

GOOD_QUOTE = "Nếu không hợp lệ, hàm trả về đúng chuỗi INVALID"
GOOD_TEXT = (
    f'Theo mục 3.1, hàm trả về INVALID [s7].\n\n[[NGUON]]\nstatus: answered\n- s7: "{GOOD_QUOTE}"\n'
)


def chunked(text: str, size: int = 12) -> list[str]:
    return [text[i : i + size] for i in range(0, len(text), size)]


def reply(text: str = GOOD_TEXT, **kw) -> FakeReply:
    return FakeReply(chunks=chunked(text), **kw)


def fixed(text: str = GOOD_TEXT, **kw) -> Callable[[str, Prompt], FakeReply]:
    return lambda model, prompt: reply(text, **kw)


@pytest.fixture
async def kb(db) -> KbStore:
    store = KbStore(db)
    pages = sample_pages()
    await store.insert_pages(pages)
    assert await store.activate(sample_doc(pages), expected_run_id=None)
    return store


class Rig:
    def __init__(
        self,
        kb: KbStore,
        answer_script: Callable[[str, Prompt], FakeReply],
        aux_script: Callable[[str, Prompt], FakeReply] | None = None,
        *,
        tracer: RecordingTracer | None = None,
        fallback_script: Callable[[str, Prompt], FakeReply] | None = None,
        **overrides: object,
    ) -> None:
        self.settings = make_settings(**overrides)
        self.answer_provider = FakeProvider(answer_script)
        self.aux_provider = FakeProvider(aux_script or fixed("Tóm tắt cố định."))
        self.fallback_provider = FakeProvider(fallback_script or fixed("dự phòng"))
        s = self.settings
        providers = {"fake": self.answer_provider, "fallback": self.fallback_provider}
        answer_routes = [ModelRoute("fake", "answer")]
        if fallback_script is not None:
            answer_routes.append(ModelRoute("fallback", "backup"))
        self.tracer = tracer or RecordingTracer()
        llm = LlmClients(
            answer=LlmClient(
                providers,
                answer_routes,
                first_token_timeout_s=s.llm_first_token_timeout_s,
                idle_timeout_s=s.llm_idle_timeout_s,
            ),
            aux=LlmClient(
                {"fake": self.aux_provider},
                [ModelRoute("fake", "aux")],
                first_token_timeout_s=s.llm_first_token_timeout_s,
                idle_timeout_s=s.llm_idle_timeout_s,
            ),
        )
        self.deps = AnswerDeps(kb=kb, llm=llm, tracer=self.tracer, settings=s)
        self.graph = build_answer_graph(self.deps)

    async def events(self, request=None) -> list[tuple[str, object]]:
        return [e async for e in run_answer(request or make_request(), self.deps, self.graph)]


def names(events: list[tuple[str, object]]) -> list[str]:
    out: list[str] = []
    for name, payload in events:
        label = f"step({payload.name})" if name == "step" else name  # type: ignore[attr-defined]
        if not (name == "delta" and out and out[-1] == "delta"):
            out.append(label)
    return out


def final_of(events: list[tuple[str, object]]) -> FinalEvent:
    (final,) = [p for n, p in events if n == "final"]
    assert isinstance(final, FinalEvent)
    return final


def long_history(turns: int = 10) -> list[HistoryTurn]:
    return [
        HistoryTurn(id=f"{i:024x}", role="user" if i % 2 else "assistant", content="x" * 800)
        for i in range(1, turns + 1)
    ]


async def test_event_order_and_answer_equals_deltas(kb: KbStore) -> None:
    rig = Rig(kb, fixed())
    events = await rig.events()
    assert names(events) == [
        "step(load_scope)",
        "step(generate)",
        "delta",
        "step(verify_citations)",
        "final",
    ]
    deltas = [p.text for n, p in events if n == "delta"]  # type: ignore[attr-defined]
    final = final_of(events)
    assert "".join(deltas) == final.answer == "Theo mục 3.1, hàm trả về INVALID [s7]."
    assert not any("[[NGUON]]" in d or "NGUON" in d for d in deltas)
    assert final.usage.llm_calls == 1 and final.mode == "full_context"
    assert len(rig.answer_provider.calls) == 1
    assert len(rig.aux_provider.calls) == 0
    options = rig.answer_provider.calls[0][2]
    assert options.thinking == rig.settings.llm_thinking and options.temperature == 0
    assert options.max_output_tokens == rig.settings.max_answer_tokens


async def test_trace_spans_generation_and_trace_id(kb: KbStore) -> None:
    usage = Usage(
        input_tokens=100,
        output_tokens=20,
        cached_tokens=40,
        thinking_tokens=7,
        llm_calls=1,
        model="fake-1",
        provider="fake",
    )
    rig = Rig(kb, fixed(model="fake-1", usage=usage))
    request = make_request()
    final = final_of(await rig.events(request))
    (trace,) = rig.tracer.traces
    assert trace["spans"] == ["load_scope", "generate", "verify_citations"]
    assert trace["generations"] == [("answer", "fake-1", usage)]
    assert trace["request_id"] == request.request_id and trace["user_ref"] == request.user_ref
    assert final.trace_id == "trace-test-1"
    assert final.usage.thinking_tokens == 7 and final.usage.cached_tokens == 40


async def test_valid_citation_kept_with_version(kb: KbStore) -> None:
    final = final_of(await Rig(kb, fixed()).events())
    assert final.status == "answered"
    assert final.citations[0].version == sample_doc().version
    assert final.citations[0].section_no == "3.1" and final.checks.citations_dropped == 0


async def test_missing_block_gives_low_confidence(kb: KbStore) -> None:
    final = final_of(await Rig(kb, fixed("Chỉ có văn xuôi, không có khối cuối.")).events())
    assert final.status == "low_confidence" and final.citations == []
    assert final.answer == "Chỉ có văn xuôi, không có khối cuối."


async def test_empty_prose_still_gives_nonempty_answer(kb: KbStore) -> None:
    only_block = f'[[NGUON]]\nstatus: answered\n- s7: "{GOOD_QUOTE}"\n'
    events = await Rig(kb, fixed(only_block)).events()
    deltas = [p.text for n, p in events if n == "delta"]  # type: ignore[attr-defined]
    final = final_of(events)
    assert deltas == [EMPTY_ANSWER_VI]
    assert final.answer == EMPTY_ANSWER_VI and final.status == "low_confidence"


async def test_title_only_when_history_is_empty(kb: KbStore) -> None:
    text = GOOD_TEXT.replace("status: answered", "status: answered\ntitle: Chuẩn hoá biển số")
    assert final_of(await Rig(kb, fixed(text)).events()).suggested_title == "Chuẩn hoá biển số"
    history = [HistoryTurn(id="a1", role="user", content="câu cũ")]
    final = final_of(await Rig(kb, fixed(text)).events(make_request(history=history)))
    assert final.suggested_title is None


async def test_code_block_replaced_and_counted(
    kb: KbStore, caplog: pytest.LogCaptureFixture
) -> None:
    code = "\n".join(f"    total{i} += price{i} * 2;" for i in range(12))
    text = f"Em tham khảo.\n```cpp\n{code}\n```\nXong.\n\n[[NGUON]]\nstatus: declined_code\n"
    rig = Rig(kb, fixed(text))
    with caplog.at_level(logging.INFO):
        final = final_of(await rig.events())
    assert final.checks.code_blocks_replaced == 1
    assert CODE_REPLACEMENT_VI in final.answer and "total0" not in final.answer
    assert final.status == "declined_code"
    records = [r for r in caplog.records if r.getMessage() == "code_block_replaced"]
    assert len(records) == 1
    logged = json.loads(JsonFormatter().format(records[0]))
    assert logged["event"] == "code_block_replaced"
    assert {"reason", "lines", "fenced", "inline"} <= set(logged)
    assert all("total0" not in JsonFormatter().format(r) for r in caplog.records)
    assert [name for name, _ in rig.tracer.traces[0]["events"]] == ["code_block_replaced"]


async def test_thoughts_never_streamed(kb: KbStore) -> None:
    events = await Rig(kb, fixed(thoughts=["SUY-NGHĨ-RIÊNG-TƯ"])).events()
    assert "SUY-NGHĨ" not in "".join(p.model_dump_json() for _, p in events)  # type: ignore[attr-defined]


async def test_spec_not_found(kb: KbStore) -> None:
    rig = Rig(kb, fixed())
    events = await rig.events(make_request(spec_document_id="665f000000000000000009ff"))
    assert names(events) == ["step(load_scope)", "error"]
    error = events[-1][1]
    assert (error.code, error.retryable) == ("spec_not_found", False)  # type: ignore[attr-defined]


async def test_spec_of_other_assignment_is_not_found(kb: KbStore) -> None:
    rig = Rig(kb, fixed())
    events = await rig.events(make_request(assignment_id="665f00000000000000000299"))
    assert "delta" not in names(events) and events[-1][0] == "error"
    assert events[-1][1].code == "spec_not_found" and events[-1][1].retryable is False  # type: ignore[attr-defined]
    assert len(rig.answer_provider.calls) == 0


async def test_provider_down_gives_retryable_error(kb: KbStore) -> None:
    down = FakeReply(chunks=[], fail_before=ProviderError("fake", "server_error", retryable=True))
    events = await Rig(kb, lambda m, p: down).events()
    assert events[-1][0] == "error"
    assert events[-1][1].code == "provider_unavailable" and events[-1][1].retryable is True  # type: ignore[attr-defined]
    assert [n for n, _ in events].count("final") == 0


async def test_deadline_gives_retryable_error(kb: KbStore) -> None:
    rig = Rig(
        kb,
        fixed(delay_s=0.5),
        answer_deadline_s=0.05,
        llm_first_token_timeout_s=5.0,
        llm_idle_timeout_s=5.0,
    )
    events = await rig.events()
    assert events[-1][1].code == "deadline_exceeded" and events[-1][1].retryable is True  # type: ignore[attr-defined]


async def test_unexpected_error_gives_internal_error(kb: KbStore) -> None:
    def boom(model: str, prompt: Prompt) -> FakeReply:
        raise RuntimeError("không mong đợi")

    events = await Rig(kb, boom).events()
    assert events[-1][1].code == "internal_error" and events[-1][1].retryable is True  # type: ignore[attr-defined]


async def test_interrupted_stream_gives_error_without_fallback(kb: KbStore) -> None:
    rig = Rig(
        kb,
        lambda m, p: FakeReply(chunks=chunked("Đang trả lời dở dang ở đây"), fail_after_chunks=2),
        fallback_script=fixed("không được gọi"),
    )
    events = await rig.events()
    assert "delta" in names(events)
    assert events[-1][1].code == "provider_unavailable" and events[-1][1].retryable is True  # type: ignore[attr-defined]
    assert len(rig.fallback_provider.calls) == 0


async def test_memory_after_final_when_over_budget(kb: KbStore) -> None:
    holder: dict[str, int] = {}
    rig: Rig

    def aux(model: str, prompt: Prompt) -> FakeReply:
        holder["answer_streams_closed"] = rig.answer_provider.closed
        return FakeReply(chunks=["Sinh viên đã hỏi về đề."], model="fake-aux")

    rig = Rig(kb, fixed(), aux)
    history = long_history()
    events = await rig.events(make_request(history=history))
    assert [n for n, _ in events][-2:] == ["final", "memory"]
    memory = events[-1][1]
    assert memory.history_summary == "Sinh viên đã hỏi về đề."  # type: ignore[attr-defined]
    assert memory.summarized_until == history[5].id  # type: ignore[attr-defined]
    assert len(rig.aux_provider.calls) == 1 and holder["answer_streams_closed"] == 1
    assert rig.tracer.traces[0]["spans"][-1] == "summarize_memory"

    under = Rig(kb, fixed(), aux)
    short = await under.events(make_request(history=history[:2]))
    assert "memory" not in [n for n, _ in short]


async def test_failed_summary_is_logged_not_sent(kb: KbStore) -> None:
    def broken(model: str, prompt: Prompt) -> FakeReply:
        return FakeReply(chunks=[], fail_before=ProviderError("fake", "x", retryable=False))

    events = await Rig(kb, fixed(), broken).events(make_request(history=long_history()))
    assert [n for n, _ in events][-1] == "final"
    assert "error" not in [n for n, _ in events]


def slow_rig(kb: KbStore) -> Rig:
    return Rig(kb, lambda m, p: FakeReply(chunks=chunked("Câu trả lời " * 40), delay_s=0.05))


async def test_cancel_closes_provider_stream(kb: KbStore) -> None:
    rig = slow_rig(kb)
    request = make_request(history=long_history())

    async def consume() -> None:
        async for name, _ in run_answer(request, rig.deps, rig.graph):
            if name == "delta":
                raise asyncio.CancelledError

    task = asyncio.create_task(consume())
    with pytest.raises(asyncio.CancelledError):
        await task
    await asyncio.sleep(0.3)
    assert rig.answer_provider.closed == 1
    assert len(rig.aux_provider.calls) == 0


async def test_cancel_scope_of_anyio_closes_provider_stream(kb: KbStore) -> None:
    """Dưới `fastapi.sse` người duyệt bị huỷ bằng cancel scope anyio (spike ai-llm LG4)."""
    rig = slow_rig(kb)
    request = make_request(history=long_history())
    seen: list[str] = []
    async with anyio.create_task_group() as tg:

        async def consume() -> None:
            async for name, _ in run_answer(request, rig.deps, rig.graph):
                seen.append(name)
                if name == "delta":
                    tg.cancel_scope.cancel()

        tg.start_soon(consume)
    await asyncio.sleep(0.3)
    assert "delta" in seen and "final" not in seen
    assert rig.answer_provider.closed == 1
    assert len(rig.aux_provider.calls) == 0
