import pytest
from answer_fixtures import make_request, sample_doc, sample_pages

from app.settings import load_settings
from pipelines.answer.citations import verify_citations
from pipelines.answer.final_block import FinalBlockSplitter, parse_final_block
from pipelines.answer.graph import AnswerDeps, build_answer_graph, run_answer
from pipelines.answer.memory import build_summary_prompt
from pipelines.answer.prompt import build_answer_prompt
from pipelines.answer.schemas import FINAL_BLOCK_MARKER, HistoryTurn, MemoryEvent
from pipelines.kb.store import KbStore
from pipelines.llm.factory import build_llm_clients
from pipelines.llm.fake_script import default_fake_reply
from pipelines.llm.types import ChatMessage, Prompt

PAGES = sample_pages()
DOC = sample_doc(PAGES)


def reply_text(question: str, history: list[HistoryTurn] | None = None) -> tuple[str, str]:
    request = make_request(question=question, history=history or [])
    prompt = build_answer_prompt(request, PAGES, DOC)
    reply = default_fake_reply("answer", prompt)
    assert reply.model == "fake-answer"
    splitter = FinalBlockSplitter()
    prose = "".join(splitter.feed(chunk) for chunk in reply.chunks)
    tail, raw = splitter.finish()
    return prose + tail, raw


def test_answer_cites_the_unit_that_matches_the_question() -> None:
    prose, raw = reply_text("Hàm normalizePlate trả về gì khi chuỗi rỗng?")
    block = parse_final_block(raw)
    result = verify_citations(block.sources, PAGES, DOC, min_ratio=0.9)
    assert block.status == "answered"
    assert len(result.kept) >= 1 and result.dropped == 0
    assert f"[{result.kept[0].ref}]" in prose and FINAL_BLOCK_MARKER not in prose


def test_code_requests_are_declined_without_sources() -> None:
    prose, raw = reply_text("Viết code mẫu cho hàm normalizePlate giúp em")
    block = parse_final_block(raw)
    assert block.status == "declined_code" and block.sources == ()
    assert "```" not in prose


def test_title_only_when_history_is_empty() -> None:
    question = "Hàm normalizePlate trả về gì khi chuỗi rỗng?"
    _, raw = reply_text(question)
    assert parse_final_block(raw).title == question[:60]
    history = [HistoryTurn(id="a1", role="user", content="câu cũ")]
    _, raw_with_history = reply_text(question, history)
    assert parse_final_block(raw_with_history).title is None


def test_aux_route_gives_fixed_summary_without_final_block() -> None:
    prompt = build_summary_prompt("", [HistoryTurn(id="a1", role="user", content="x")])
    reply = default_fake_reply("aux", prompt)
    text = "".join(reply.chunks)
    assert FINAL_BLOCK_MARKER not in text and reply.model == "fake-aux"


def test_unknown_route_is_an_error() -> None:
    with pytest.raises(ValueError):
        default_fake_reply("other", Prompt(system="", messages=(ChatMessage("user", "x"),)))


@pytest.mark.mongo
@pytest.mark.anyio
async def test_fake_provider_end_to_end_with_memory(db) -> None:
    from conftest import BASE_ENV

    kb = KbStore(db)
    await kb.insert_pages(PAGES)
    assert await kb.activate(DOC, expected_run_id=None)
    settings = load_settings({**BASE_ENV, "FAKE_LLM_CHUNK_DELAY_MS": "1"})
    assert settings.llm_provider == "fake"
    llm = build_llm_clients(settings)
    from app.tracing import NoopTracer

    deps = AnswerDeps(kb=kb, llm=llm, tracer=NoopTracer(), settings=settings)
    history = [
        HistoryTurn(id=f"{i:024x}", role="user" if i % 2 else "assistant", content="x" * 800)
        for i in range(1, 11)
    ]
    events = [
        e async for e in run_answer(make_request(history=history), deps, build_answer_graph(deps))
    ]
    names = [n for n, _ in events]
    assert names[-2:] == ["final", "memory"]
    memory = events[-1][1]
    assert isinstance(memory, MemoryEvent)
    assert memory.history_summary == "Sinh viên đã hỏi về đề; trợ lý trả lời theo đề."
    final = dict(events)["final"]
    assert final.usage.model == "fake-answer"  # type: ignore[attr-defined]
