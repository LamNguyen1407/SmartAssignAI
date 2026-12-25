import asyncio
import json
import logging
import time
from collections.abc import Callable, Sequence
from pathlib import Path

import anyio
import pytest
from answer_fixtures import make_request, sample_doc, sample_pages
from conftest import RecordingTracer, SearchFixture, make_settings
from pymongo.errors import OperationFailure
from sse_helpers import key_paths, parse_sse

from app.logging import JsonFormatter
from pipelines.answer.code_guard import CODE_REPLACEMENT_VI
from pipelines.answer.graph import AnswerDeps, build_answer_graph, run_answer
from pipelines.answer.schemas import EMPTY_ANSWER_VI, FinalEvent, HistoryTurn
from pipelines.kb.store import KbPage, KbStore, faq_page_text
from pipelines.llm.client import LlmClient
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.errors import ProviderError
from pipelines.llm.factory import LlmClients
from pipelines.llm.fake import FakeProvider, FakeReply
from pipelines.llm.types import ModelRoute, Prompt, Usage
from pipelines.retrieval.search import AtlasChunkSearch, ChunkSearch, SearchUnavailable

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


class RecordingEmbedder(FakeEmbedder):
    def __init__(self, delay_s: float = 0.0) -> None:
        super().__init__()
        self.inputs: list[str] = []
        self._delay_s = delay_s

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        self.inputs.extend(texts)
        await asyncio.sleep(self._delay_s)
        return await super().embed(texts)


class Rig:
    def __init__(
        self,
        kb: KbStore,
        answer_script: Callable[[str, Prompt], FakeReply],
        aux_script: Callable[[str, Prompt], FakeReply] | None = None,
        *,
        tracer: RecordingTracer | None = None,
        fallback_script: Callable[[str, Prompt], FakeReply] | None = None,
        search: ChunkSearch | None = None,
        embedder: RecordingEmbedder | None = None,
        clock: Callable[[], float] = time.monotonic,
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
                clock=clock,
            ),
            aux=LlmClient(
                {"fake": self.aux_provider},
                [ModelRoute("fake", "aux")],
                first_token_timeout_s=s.llm_first_token_timeout_s,
                idle_timeout_s=s.llm_idle_timeout_s,
                clock=clock,
            ),
            review=None,  # type: ignore[arg-type]  # đồ thị trả lời không gọi S5
        )
        self.embedder = embedder or RecordingEmbedder()
        self.deps = AnswerDeps(
            kb=kb,
            llm=llm,
            tracer=self.tracer,
            settings=s,
            embedder=self.embedder,
            # None: test `full_context` hỏng ngay nếu đồ thị chạm vào tìm kiếm
            chunk_search=search,  # type: ignore[arg-type]
            clock=clock,
        )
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


async def test_unexpected_error_gives_internal_error(
    kb: KbStore, caplog: pytest.LogCaptureFixture
) -> None:
    secret = "CAU-HOI-CUA-SINH-VIEN"

    def boom(model: str, prompt: Prompt) -> FakeReply:
        raise RuntimeError(secret)

    events = await Rig(kb, boom).events()
    assert events[-1][1].code == "internal_error" and events[-1][1].retryable is True  # type: ignore[attr-defined]
    [record] = [r for r in caplog.records if r.levelno >= logging.ERROR]
    # thông báo của ngoại lệ có thể chứa câu hỏi
    assert record.exc_info is None and secret not in JsonFormatter().format(record)
    assert (record.fields["code"], record.fields["error"]) == ("internal_error", "RuntimeError")
    assert any(frame.endswith(" boom") for frame in record.fields["frames"])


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


FEE_QUESTION = "Phí chiếm chỗ của phiên 90 phút là bao nhiêu?"
FOLLOW_UP = "Thế còn 95 phút thì sao?"
REWRITTEN = "Phiên sạc 95 phút bị tính bao nhiêu khối phí chiếm chỗ?"
FEE_TEXT = (
    "Tính 1 khối [s8].\n\n[[NGUON]]\nstatus: answered\n"
    '- s8: "khối cuối chưa đủ 30 phút vẫn tính là một khối"\n'
)
FEE_HISTORY = [
    HistoryTurn(id="a1", role="user", content=FEE_QUESTION),
    HistoryTurn(id="a2", role="assistant", content="5.000 đồng [s8]."),
]


def search_rig(fixture: SearchFixture, answer: str = FEE_TEXT, aux=None, **kw) -> Rig:
    kw.setdefault("search", AtlasChunkSearch(fixture.db["kbchunks"], num_candidates=100))
    return Rig(KbStore(fixture.db), fixed(answer), aux, **kw)


def fee_request(**overrides: object):
    return make_request(**{"question": FEE_QUESTION, "mode_override": "retrieval", **overrides})


def follow_up_request():
    return fee_request(question=FOLLOW_UP, history=FEE_HISTORY)


def steps(events: list[tuple[str, object]]) -> list[str]:
    return [p.name for n, p in events if n == "step"]  # type: ignore[attr-defined]


def logged(caplog: pytest.LogCaptureFixture, event: str) -> list[dict]:
    return [
        json.loads(JsonFormatter().format(r)) for r in caplog.records if r.getMessage() == event
    ]


async def test_full_context_path_unchanged(kb: KbStore) -> None:
    rig = Rig(kb, fixed())
    events = await rig.events(make_request(history=FEE_HISTORY))
    assert steps(events) == ["load_scope", "generate", "verify_citations"]
    final = final_of(events)
    assert final.mode == "full_context" and final.retrieval is None
    assert final.usage.llm_calls == 1
    assert rig.embedder.inputs == [] and rig.aux_provider.calls == []


async def test_auto_retrieval_over_budget(search_db: SearchFixture) -> None:
    rig = search_rig(search_db, full_context_token_budget=1000)
    final = final_of(await rig.events(fee_request(mode_override=None)))
    assert final.mode == "retrieval" and final.retrieval is not None


async def test_first_turn_retrieves_without_rewrite(search_db: SearchFixture) -> None:
    rig = search_rig(search_db)
    events = await rig.events(fee_request())
    assert steps(events) == ["load_scope", "retrieve", "generate", "verify_citations"]
    assert rig.aux_provider.calls == []
    final = final_of(events)
    assert final.usage.llm_calls == 1
    assert final.status == "answered" and [c.ref for c in final.citations] == ["s8"]


async def test_follow_up_rewrites_once(search_db: SearchFixture) -> None:
    spent = Usage(100, 10, 5, 2, 1, "big", "fake")
    aux_spent = Usage(30, 4, 0, 1, 1, "small", "fake")
    rig = search_rig(search_db, aux=lambda m, p: FakeReply(chunks=[REWRITTEN], usage=aux_spent))
    rig.answer_provider._script = fixed(FEE_TEXT, usage=spent)
    events = await rig.events(follow_up_request())
    assert steps(events) == [
        "load_scope",
        "rewrite_query",
        "retrieve",
        "generate",
        "verify_citations",
    ]
    assert len(rig.aux_provider.calls) == 1
    options = rig.aux_provider.calls[0][2]
    assert (options.max_output_tokens, options.thinking) == (1024, rig.settings.aux_thinking)
    (embedded,) = rig.embedder.inputs
    assert REWRITTEN in embedded
    prompt = rig.answer_provider.calls[0][1]
    assert prompt.messages[-1].content.endswith(FOLLOW_UP)
    assert REWRITTEN not in prompt.system + "".join(m.content for m in prompt.messages)
    usage = final_of(events).usage
    assert (usage.llm_calls, usage.input_tokens, usage.output_tokens) == (2, 130, 14)
    assert (usage.cached_tokens, usage.thinking_tokens) == (5, 3)
    assert (usage.model, usage.provider) == ("big", "fake")


async def test_rewrite_failure_still_answers(
    search_db: SearchFixture, caplog: pytest.LogCaptureFixture
) -> None:
    error = ProviderError("fake", "server_error", retryable=True, status=503)
    rig = search_rig(search_db, aux=lambda m, p: FakeReply(chunks=[], fail_before=error))
    with caplog.at_level(logging.INFO):
        final = final_of(await rig.events(follow_up_request()))
    assert len(rig.aux_provider.calls) == 2
    assert final.usage.llm_calls == 3 and final.usage.model == "fake-1"
    assert [name for name, _, _ in rig.tracer.traces[0]["generations"]] == ["answer"]
    assert FOLLOW_UP in rig.embedder.inputs[0]
    (line,) = logged(caplog, "rewrite_failed")
    assert line["failure"] == "unavailable"
    assert FOLLOW_UP not in "".join(JsonFormatter().format(r) for r in caplog.records)


async def test_slow_rewrite_is_cut_and_empty_rewrite_is_counted(
    search_db: SearchFixture, caplog: pytest.LogCaptureFixture
) -> None:
    slow = search_rig(search_db, aux=fixed(REWRITTEN, delay_s=1.0), rewrite_deadline_s=0.05)
    empty = search_rig(search_db, aux=lambda m, p: FakeReply(chunks=['""\n']))
    with caplog.at_level(logging.INFO):
        assert final_of(await slow.events(follow_up_request())).usage.llm_calls == 2
        assert final_of(await empty.events(follow_up_request())).usage.llm_calls == 2
    assert [line["failure"] for line in logged(caplog, "rewrite_failed")] == ["timeout", "empty"]


async def test_retrieval_view(search_db: SearchFixture) -> None:
    rig = search_rig(search_db)
    view = final_of(await rig.events(fee_request(question="Mục 3.2 tính phí thế nào?"))).retrieval
    assert view is not None
    assert view.identifier_refs == ["s8"]
    assert view.unit_refs[0] == "s8" and view.unit_refs[-1] == "s26"
    assert len(set(view.chunk_refs)) == len(view.chunk_refs) > 0
    assert len(set(view.unit_refs)) == len(view.unit_refs)
    last = rig.answer_provider.calls[0][1].messages[-1].content
    assert all(f"=== [{ref}] " in last for ref in view.unit_refs[:-1])


async def test_citation_outside_prompt_dropped(search_db: SearchFixture) -> None:
    (page,) = [p for p in search_db.pages if p.section_path[-1] == "6.2. Công cụ AI"]
    quote = page.text.splitlines()[2][:80]
    text = f'Xem [{page.ref}].\n\n[[NGUON]]\nstatus: answered\n- {page.ref}: "{quote}"\n'
    rig = search_rig(search_db, text, retrieval_top_k=2)
    final = final_of(await rig.events(fee_request()))
    assert final.retrieval is not None and page.ref not in final.retrieval.unit_refs
    assert final.checks.citations_dropped == 1 and final.citations == []
    assert final.status == "low_confidence"
    whole = final_of(await rig.events(fee_request(mode_override="full_context")))
    assert whole.status == "answered" and len(whole.citations) == 1


async def test_retrieval_unavailable_without_index(
    kb: KbStore, db, caplog: pytest.LogCaptureFixture
) -> None:
    rig = Rig(kb, fixed(), search=AtlasChunkSearch(db["kbchunks"], num_candidates=100))
    with caplog.at_level(logging.INFO):
        events = await rig.events(fee_request())
    assert names(events) == ["step(load_scope)", "step(retrieve)", "error"]
    error = events[-1][1]
    assert (error.code, error.retryable) == ("retrieval_unavailable", True)  # type: ignore[attr-defined]
    assert rig.answer_provider.calls == []
    (line,) = logged(caplog, "retrieval_unavailable")
    assert line["reason"] == "index_not_ready"
    assert (line["causeType"], line["causeCode"], line["causeStatus"]) == (None, None, None)


class RejectingEmbedder(RecordingEmbedder):
    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        raise ProviderError("gemini", "request_rejected", retryable=False, status=400)


class FailingSearch(AtlasChunkSearch):
    async def embedding_models(self, flt) -> set[str]:
        raise SearchUnavailable("search_failed") from OperationFailure("chi-tiet-rieng", 8000)


@pytest.mark.parametrize(
    ("part", "expected"),
    [
        ("embedder", ("embedding_failed", "ProviderError", "request_rejected", 400)),
        ("search", ("search_failed", "OperationFailure", 8000, None)),
    ],
)
async def test_cause_of_retrieval_unavailable_is_logged(
    search_db: SearchFixture,
    caplog: pytest.LogCaptureFixture,
    part: str,
    expected: tuple[object, ...],
) -> None:
    kw: dict[str, object] = {"embedder": RejectingEmbedder()}
    if part == "search":
        kw = {"search": FailingSearch(search_db.db["kbchunks"], num_candidates=100)}
    with caplog.at_level(logging.INFO):
        await search_rig(search_db, **kw).events(fee_request())
    (line,) = logged(caplog, "retrieval_unavailable")
    fields = ("reason", "causeType", "causeCode", "causeStatus")
    assert tuple(line[name] for name in fields) == expected
    assert "chi-tiet-rieng" not in json.dumps(line)


async def test_chunks_of_another_embedding_model_are_not_retryable(
    search_db: SearchFixture,
) -> None:
    embedder = RecordingEmbedder()
    embedder.model = "other-embedding"
    events = await search_rig(search_db, embedder=embedder).events(fee_request())
    error = events[-1][1]
    assert (error.code, error.retryable) == ("retrieval_unavailable", False)  # type: ignore[attr-defined]
    assert "delta" not in names(events)


async def test_full_context_ignores_recipe(kb: KbStore, db) -> None:
    pages = await kb.load_active_pages(make_request().spec_document_id)
    old = {"documentId": pages[0].document_id, "ingestRunId": pages[0].run_id}
    await db["kbchunks"].insert_one({**old, "embeddingModel": "fake-embedding"})
    search = AtlasChunkSearch(db["kbchunks"], num_candidates=100)
    assert await search.embedding_recipe(old) == 0
    final = final_of(await Rig(kb, fixed(), search=search).events())
    assert final.mode == "full_context" and final.status == "answered"


class HangingSearch(AtlasChunkSearch):
    async def ready(self) -> bool:
        await asyncio.sleep(5)
        return True


@pytest.mark.parametrize("slow_part", ["embedder", "search"])
async def test_total_deadline_covers_retrieval(search_db: SearchFixture, slow_part: str) -> None:
    kw: dict[str, object] = {"embedder": RecordingEmbedder(delay_s=5)}
    if slow_part == "search":
        kw = {"search": HangingSearch(search_db.db["kbchunks"], num_candidates=100)}
    rig = search_rig(search_db, answer_deadline_s=0.3, **kw)
    started = time.monotonic()
    events = await rig.events(fee_request())
    assert time.monotonic() - started < 2
    assert events[-1][0] == "error" and "delta" not in names(events)
    assert events[-1][1].code == "deadline_exceeded" and events[-1][1].retryable is True  # type: ignore[attr-defined]
    assert rig.answer_provider.calls == []


async def test_total_deadline_covers_rewrite(search_db: SearchFixture) -> None:
    rig = search_rig(search_db, aux=fixed(REWRITTEN, delay_s=5), answer_deadline_s=0.3)
    started = time.monotonic()
    events = await rig.events(follow_up_request())
    assert time.monotonic() - started < 2
    assert events[-1][1].code == "deadline_exceeded" and "delta" not in names(events)  # type: ignore[attr-defined]
    assert rig.answer_provider.calls == []


async def test_answer_uses_the_deadline_set_at_load_scope(
    search_db: SearchFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = [1000.0]

    def aux(model: str, prompt: Prompt) -> FakeReply:
        now[0] += 5
        return FakeReply(chunks=[REWRITTEN])

    rig = search_rig(search_db, aux=aux, clock=lambda: now[0])
    seen: list[float] = []
    stream = rig.deps.llm.answer.stream

    def recording(prompt, options, *, deadline: float):
        seen.append(deadline)
        return stream(prompt, options, deadline=deadline)

    monkeypatch.setattr(rig.deps.llm.answer, "stream", recording)
    final_of(await rig.events(follow_up_request()))
    assert now[0] == 1005.0
    assert seen == [1000.0 + rig.settings.answer_deadline_s]


async def test_trace_has_retrieval_spans(
    search_db: SearchFixture, caplog: pytest.LogCaptureFixture
) -> None:
    rig = search_rig(search_db, aux=lambda m, p: FakeReply(chunks=[REWRITTEN]))
    with caplog.at_level(logging.INFO):
        final = final_of(await rig.events(follow_up_request()))
    (trace,) = rig.tracer.traces
    assert trace["spans"] == [
        "load_scope",
        "rewrite_query",
        "retrieve",
        "generate",
        "verify_citations",
    ]
    assert [name for name, _, _ in trace["generations"]] == ["rewrite_query", "answer"]
    ((name, metadata),) = trace["events"]
    assert name == "retrieval" and final.retrieval is not None
    assert set(metadata) == {
        "vectorHits",
        "textHits",
        "identifierRefs",
        "unitRefs",
        "contextTokens",
    }
    assert metadata["unitRefs"] == final.retrieval.unit_refs
    (line,) = logged(caplog, "retrieval_done")
    assert metadata.items() <= line.items()
    dumped = json.dumps(metadata, ensure_ascii=False) + "".join(
        JsonFormatter().format(r) for r in caplog.records
    )
    assert FOLLOW_UP not in dumped and REWRITTEN not in dumped


GRAY_CODE = "\n".join(f"    total{i} += price{i} * 2;" for i in range(6))
GRAY_BLOCK = f"```cpp\n{GRAY_CODE}\n```\n"
GRAY_PROSE = f"Ý tưởng cho em.\n{GRAY_BLOCK}Đoạn văn sau khối [s7]."
GRAY_TEXT = f'{GRAY_PROSE}\n\n[[NGUON]]\nstatus: answered\n- s7: "{GOOD_QUOTE}"\n'
REVIEW_USAGE = Usage(30, 4, 0, 1, 1, "small", "fake")


def verdict(kind: str, **kw) -> Callable[[str, Prompt], FakeReply]:
    text = json.dumps({"verdict": kind, "reason": "x"})
    return lambda model, prompt: FakeReply(chunks=[text], usage=REVIEW_USAGE, **kw)


def shown(events: list[tuple[str, object]]) -> str:
    return "".join(p.text for n, p in events if n == "delta")  # type: ignore[attr-defined]


GRAY_ORDER = [
    "step(load_scope)",
    "step(generate)",
    "delta",
    "step(review_code)",
    "delta",
    "step(verify_citations)",
    "final",
]


async def test_gray_block_allowed(kb: KbStore) -> None:
    rig = Rig(kb, fixed(GRAY_TEXT), verdict("allow"))
    events = await rig.events()
    assert names(events) == GRAY_ORDER
    at = [n == "step" and p.name == "review_code" for n, p in events].index(True)  # type: ignore[attr-defined]
    assert shown(events[:at]) == "Ý tưởng cho em.\n"
    final = final_of(events)
    assert final.answer == shown(events) == GRAY_PROSE
    assert final.status == "answered"
    assert (final.checks.code_blocks_reviewed, final.checks.code_blocks_replaced) == (1, 0)
    answer_usage = rig.tracer.traces[0]["generations"][-1][2]
    assert final.usage.llm_calls == 2 and final.usage.model == "fake-1"
    assert final.usage.input_tokens == answer_usage.input_tokens + 30
    ((_, prompt, options),) = rig.aux_provider.calls
    s = rig.settings
    assert (options.max_output_tokens, options.thinking) == (1024, s.aux_thinking)
    content = prompt.messages[0].content
    assert GRAY_CODE in content and make_request().question in content
    assert "startMinute" in content and "normalizePlate" in content
    assert "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc" in content


async def test_gray_block_rejected(kb: KbStore) -> None:
    events = await Rig(kb, fixed(GRAY_TEXT), verdict("block")).events()
    assert names(events) == GRAY_ORDER
    final = final_of(events)
    assert final.answer == shown(events)
    assert final.answer == f"Ý tưởng cho em.\n{CODE_REPLACEMENT_VI}\n\nĐoạn văn sau khối [s7]."
    assert (final.checks.code_blocks_reviewed, final.checks.code_blocks_replaced) == (1, 1)


async def test_finished_answer_is_logged_once_without_its_text(
    kb: KbStore, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO):
        await Rig(kb, fixed(GRAY_TEXT), verdict("block")).events()
    (line,) = logged(caplog, "answer_finished")
    assert {k: v for k, v in line.items() if k not in ("ts", "level", "event", "requestId")} == {
        "status": "answered",
        "blocksReviewed": 1,
        "blocksReplaced": 1,
    }


async def test_failed_answer_is_not_logged_as_finished(
    kb: KbStore, caplog: pytest.LogCaptureFixture
) -> None:
    error = ProviderError("fake", "server_error", retryable=True, status=503)
    with caplog.at_level(logging.INFO):
        await Rig(kb, lambda m, p: FakeReply(chunks=[], fail_before=error)).events()
    assert logged(caplog, "answer_finished") == []


async def test_gray_review_timeout_replaces(kb: KbStore) -> None:
    rig = Rig(kb, fixed(GRAY_TEXT), verdict("allow", delay_s=5), gray_review_timeout_s=0.2)
    started = time.monotonic()
    events = await rig.events()
    assert time.monotonic() - started < 2
    final = final_of(events)
    assert final.answer == shown(events)
    assert CODE_REPLACEMENT_VI in final.answer and "total0" not in final.answer
    assert final.checks.code_blocks_replaced == 1
    assert final.usage.llm_calls == 2  # lần xét bị cắt vẫn là một lời gọi (K11)


async def test_gray_review_failure_replaces_and_counts_attempts(
    kb: KbStore, caplog: pytest.LogCaptureFixture
) -> None:
    error = ProviderError("fake", "server_error", retryable=True, status=503)
    rig = Rig(kb, fixed(GRAY_TEXT), lambda m, p: FakeReply(chunks=[], fail_before=error))
    with caplog.at_level(logging.INFO):
        final = final_of(await rig.events())
    assert CODE_REPLACEMENT_VI in final.answer and "total0" not in final.answer
    assert len(rig.aux_provider.calls) == 2 and final.usage.llm_calls == 3
    assert [name for name, _, _ in rig.tracer.traces[0]["generations"]] == ["answer"]
    (line,) = logged(caplog, "code_block_reviewed")
    assert (line["outcome"], line["model"]) == ("unavailable", None)


async def test_two_gray_blocks_are_reviewed_one_by_one(kb: KbStore) -> None:
    second = GRAY_BLOCK.replace("total", "count")
    prose = f"Một.\n{GRAY_BLOCK}Hai.\n{second.rstrip()}"
    answers = iter(["allow", "block"])
    rig = Rig(kb, fixed(prose), lambda m, p: verdict(next(answers))(m, p))
    events = await rig.events()
    assert steps(events).count("review_code") == 2 and steps(events)[-1] == "verify_citations"
    final = final_of(events)
    assert final.answer == shown(events) == f"Một.\n{GRAY_BLOCK}Hai.\n{CODE_REPLACEMENT_VI}"
    assert (final.checks.code_blocks_reviewed, final.checks.code_blocks_replaced) == (2, 1)
    assert final.usage.llm_calls == 3


@pytest.mark.parametrize("off", [{"gray_review_enabled": False}, {"gray_min_lines": 10}])
async def test_disabled_keeps_m1_behavior(kb: KbStore, off: dict[str, object]) -> None:
    rig = Rig(kb, fixed(GRAY_TEXT), verdict("block"), **off)
    events = await rig.events()
    assert "review_code" not in steps(events)
    final = final_of(events)
    assert final.answer == GRAY_PROSE and final.checks.code_blocks_reviewed == 0
    assert rig.aux_provider.calls == [] and final.usage.llm_calls == 1


async def test_review_log_has_no_question(kb: KbStore, caplog: pytest.LogCaptureFixture) -> None:
    rig = Rig(kb, fixed(GRAY_TEXT), verdict("block"))
    with caplog.at_level(logging.INFO):
        await rig.events()
    (line,) = logged(caplog, "code_block_reviewed")
    fields = ("outcome", "allowed", "lines", "fenced", "model")
    assert tuple(line[name] for name in fields) == ("block", False, 6, True, "small")
    assert line["latencyMs"] >= 0
    (replaced,) = logged(caplog, "code_block_replaced")
    assert (replaced["reason"], replaced["lines"]) == ("gray_zone", 6)
    (trace,) = rig.tracer.traces
    assert trace["spans"] == ["load_scope", "generate", "review_code", "verify_citations"]
    assert trace["generations"][0] == ("review_code", "small", REVIEW_USAGE)
    dumped = "".join(JsonFormatter().format(r) for r in caplog.records) + repr(trace["events"])
    request = make_request()
    for private in (request.question, "total0", request.user_ref):
        assert private not in dumped


async def test_review_usage_adds_to_the_rewrite_usage(search_db: SearchFixture) -> None:
    def aux(model: str, prompt: Prompt) -> FakeReply:
        if prompt.system.startswith("# rewrite_query/"):
            return FakeReply(chunks=[REWRITTEN])
        return verdict("allow")(model, prompt)

    events = await search_rig(search_db, GRAY_TEXT, aux).events(follow_up_request())
    assert steps(events)[-3:] == ["generate", "review_code", "verify_citations"]
    assert final_of(events).usage.llm_calls == 3


async def test_total_deadline_covers_the_review(kb: KbStore) -> None:
    text = f"Ý tưởng cho em.\n{GRAY_BLOCK}"
    rig = Rig(kb, fixed(text), verdict("allow", delay_s=5), answer_deadline_s=0.5)
    started = time.monotonic()
    final = final_of(await rig.events())
    assert time.monotonic() - started < 2
    assert CODE_REPLACEMENT_VI in final.answer and "total0" not in final.answer
    assert final.checks.code_blocks_reviewed == 1


async def test_review_in_retrieval_knows_names_outside_the_passages(
    search_db: SearchFixture,
) -> None:
    rig = search_rig(search_db, GRAY_TEXT, verdict("block"), retrieval_top_k=2)
    final = final_of(await rig.events(fee_request()))
    assert final.retrieval is not None and final.checks.code_blocks_replaced == 1
    in_prompt = [p for p in search_db.pages if p.ref in final.retrieval.unit_refs]
    assert not any("findTopPlate" in p.text for p in in_prompt)
    ((_, prompt, _),) = rig.aux_provider.calls
    content = prompt.messages[0].content
    assert "findTopPlate" in content and "6.2. Công cụ AI" in content


FAQ_QUOTE = "Gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm"
FAQ_TEXT = (
    "Có, bạn gửi yêu cầu phúc khảo trên hệ thống [f1].\n\n[[NGUON]]\nstatus: answered\n"
    f'- f1: "{FAQ_QUOTE}"\n'
)
F18 = Path(__file__).parents[2] / "contracts" / "v1" / "examples" / "answer-stream-faq.sse"


async def add_faq(
    kb: KbStore, seq: int = 1, version: int = 1, extra: str = "", answer: str | None = None
) -> str:
    document_id = f"6650a1b2c3d4e5f60123{seq:04d}"
    text = faq_page_text("Có được phúc khảo không?", answer or f"Có. {FAQ_QUOTE}.{extra}")
    path = (f"FAQ {seq}",)
    await kb.insert_pages([KbPage(document_id, "r", 0, f"f{seq}", None, path, None, text)])
    doc = sample_doc(
        [], document_id=document_id, version=version, format="faq", active_run_id="r", kind="faq"
    )
    assert await kb.activate(doc, expected_run_id=None)
    return document_id


def sent_system(rig: Rig) -> str:
    return rig.answer_provider.calls[-1][1].system


async def test_faq_is_in_the_prompt_and_cited(kb: KbStore) -> None:
    document_id = await add_faq(kb)
    rig = Rig(kb, fixed(FAQ_TEXT))
    final = final_of(await rig.events())
    assert final.status == "answered" and final.mode == "full_context"
    (cite,) = final.citations
    assert (cite.kind, cite.ref, cite.document_id) == ("faq", "f1", document_id)
    assert (final.checks.faq_units, final.checks.faq_units_omitted) == (1, 0)
    assert "=== [f1] FAQ 1 (áp dụng từ phiên bản 1) ===" in sent_system(rig)
    example = dict(parse_sse(F18.read_text("utf-8")))["final"]
    assert key_paths(final.model_dump(mode="json", by_alias=True)) == key_paths(example)


async def test_faq_of_a_later_spec_version_is_left_out(kb: KbStore) -> None:
    await add_faq(kb, version=2)
    rig = Rig(kb, fixed(FAQ_TEXT))
    final = final_of(await rig.events())
    assert "<faq" not in sent_system(rig)
    assert final.checks.faq_units == 0 and final.citations == []


async def test_retired_faq_is_not_citable(kb: KbStore) -> None:
    await kb.delete_document(await add_faq(kb))
    final = final_of(await Rig(kb, fixed(FAQ_TEXT)).events())
    assert final.citations == [] and final.checks.citations_dropped == 1
    assert final.status == "low_confidence"


async def test_faq_document_is_not_a_spec(kb: KbStore) -> None:
    document_id = await add_faq(kb)
    rig = Rig(kb, fixed())
    events = await rig.events(make_request(spec_document_id=document_id))
    assert names(events) == ["step(load_scope)", "error"]
    assert events[-1][1].code == "spec_not_found"  # type: ignore[attr-defined]
    assert rig.answer_provider.calls == []


async def test_faq_counts_toward_the_full_context_budget(search_db: SearchFixture) -> None:
    kb = KbStore(search_db.db)
    budget = search_db.doc.spec_tokens + 10
    before = search_rig(search_db, FAQ_TEXT, full_context_token_budget=budget)
    assert final_of(await before.events()).mode == "full_context"
    document_id = await add_faq(kb)
    try:
        rig = search_rig(search_db, FAQ_TEXT, full_context_token_budget=budget)
        final = final_of(await rig.events())
    finally:
        await kb.delete_document(document_id)
    assert final.mode == "retrieval" and final.retrieval is not None
    assert "<faq>" in sent_system(rig)
    assert "f1" not in final.retrieval.unit_refs
    assert final.status == "answered" and [c.kind for c in final.citations] == ["faq"]
    assert final.checks.faq_units == 1


async def test_faq_over_budget_is_counted_and_logged(
    kb: KbStore, caplog: pytest.LogCaptureFixture
) -> None:
    for seq in (1, 2, 3):
        await add_faq(kb, seq, extra=" Nội dung thêm của mục." * 40)
    one = len((await kb.load_active_faq_units(sample_doc().assignment_id, 1))[0].page.text) / 3
    rig = Rig(kb, fixed(FAQ_TEXT), faq_prompt_max_tokens=int(one * 2.5))
    with caplog.at_level(logging.INFO):
        final = final_of(await rig.events())
    assert (final.checks.faq_units, final.checks.faq_units_omitted) == (2, 1)
    assert "[f1] FAQ 1" not in sent_system(rig) and "[f3] FAQ 3" in sent_system(rig)
    assert final.citations == []  # f1 không nằm trong prompt nên không trích được
    (record,) = logged(caplog, "faq_units_omitted")
    assert record["assignmentId"] == sample_doc().assignment_id
    assert (record["omitted"], record["included"]) == (1, 2)
    assert all("phúc khảo" not in JsonFormatter().format(r) for r in caplog.records)


@pytest.mark.parametrize(
    ("answer", "quote"),
    [
        ("Có.", "Có."),
        ("Không.", "không"),
        ("2 ngày.", "2 ngày."),
        ("**Được**", "Được"),
        ("Có", "Có."),
        ("Có.", "Có!"),
    ],
)
async def test_short_faq_answer_quoted_whole_is_cited(kb: KbStore, answer: str, quote: str) -> None:
    await add_faq(kb, answer=answer)
    text = f'{answer} [f1]\n\n[[NGUON]]\nstatus: answered\n- f1: "{quote}"\n'
    final = final_of(await Rig(kb, fixed(text)).events())
    assert final.status == "answered" and final.checks.citations_dropped == 0
    assert [(c.ref, c.kind, c.quote) for c in final.citations] == [("f1", "faq", quote)]


async def test_short_fragment_of_a_long_faq_answer_is_dropped(kb: KbStore) -> None:
    await add_faq(kb)
    text = 'Có. [f1]\n\n[[NGUON]]\nstatus: answered\n- f1: "Có."\n'
    final = final_of(await Rig(kb, fixed(text)).events())
    assert final.status == "low_confidence" and final.citations == []
    assert final.checks.citations_dropped == 1


async def test_code_from_a_faq_still_goes_through_the_guard(kb: KbStore) -> None:
    await add_faq(kb, answer=f"Tham khảo đoạn sau.\n{GRAY_BLOCK}")
    text = (
        f"Theo giảng viên [f1].\n{GRAY_BLOCK}\n[[NGUON]]\nstatus: answered\n"
        '- f1: "Tham khảo đoạn sau."\n'
    )
    final = final_of(await Rig(kb, fixed(text), verdict("block")).events())
    assert [c.ref for c in final.citations] == ["f1"]
    assert CODE_REPLACEMENT_VI in final.answer and "total0" not in final.answer


STEP_CODE = (
    "int minutes = endMin - startMin;",
    "double energy = kwh * 3500.0;",
    "int over = minutes > 60 ? minutes - 60 : 0;",
    "int blocks = (over + 29) / 30;",
    "double idle = blocks * 5000.0;",
    "double total = energy + idle;",
    "if (member) total = total * 0.9;",
    "long rounded = ((long)total + 999) / 1000 * 1000;",
    "return (double)rounded;",
)
STEPS = ["\n".join(STEP_CODE[i : i + 3]) for i in range(0, 9, 3)]
FENCED_STEPS = "".join(f"Bước tiếp theo như sau.\n```cpp\n{code}\n```\n" for code in STEPS)
UNFENCED_STEPS = "".join(f"Bước tiếp theo như sau.\n{code}\n" for code in STEPS)
PACKED_STEPS = "Viết gọn như sau.\n```cpp\n" + "\n".join(
    code.replace("\n", " ") for code in STEPS
) + "\n```\n"  # fmt: skip


async def answer_with(
    mode: str, search_db: SearchFixture, text: str, aux
) -> tuple[Rig, list[tuple[str, object]]]:
    rig = search_rig(search_db, f"{text}Hết phần gợi ý.", aux)
    return rig, await rig.events(fee_request(mode_override=mode))


@pytest.mark.parametrize("mode", ["full_context", "retrieval"])
@pytest.mark.parametrize(
    ("text", "replaced"), [(FENCED_STEPS, 3), (UNFENCED_STEPS, 3), (PACKED_STEPS, 1)]
)
async def test_solution_in_pieces_or_packed_lines_is_reviewed_once(
    search_db: SearchFixture, mode: str, text: str, replaced: int
) -> None:
    rig, events = await answer_with(mode, search_db, text, verdict("block"))
    final = final_of(events)
    assert final.mode == mode and final.answer == shown(events)
    assert not any(line in final.answer for line in STEP_CODE)
    assert final.answer.count(CODE_REPLACEMENT_VI) == replaced
    checks = final.checks
    assert (checks.code_blocks_reviewed, checks.code_blocks_replaced) == (1, replaced)
    ((_, prompt, _),) = rig.aux_provider.calls
    content = prompt.messages[0].content
    places = [content.index(line) for line in STEP_CODE]
    assert places == sorted(places)


@pytest.mark.parametrize("mode", ["full_context", "retrieval"])
async def test_short_snippets_stay_when_the_joint_review_allows(
    search_db: SearchFixture, mode: str
) -> None:
    _, events = await answer_with(mode, search_db, FENCED_STEPS, verdict("allow"))
    final = final_of(events)
    assert final.answer == shown(events) == f"{FENCED_STEPS}Hết phần gợi ý."
    assert (final.checks.code_blocks_reviewed, final.checks.code_blocks_replaced) == (1, 0)


async def test_failed_or_slow_joint_review_replaces_every_fragment(
    search_db: SearchFixture,
) -> None:
    error = ProviderError("fake", "server_error", retryable=True, status=503)
    for aux in (
        lambda m, p: FakeReply(chunks=[], fail_before=error),
        verdict("allow", delay_s=5),
    ):
        rig = search_rig(search_db, FENCED_STEPS, aux, gray_review_timeout_s=0.2)
        final = final_of(await rig.events(fee_request()))
        assert not any(line in final.answer for line in STEP_CODE)
        assert final.checks.code_blocks_replaced == 3
