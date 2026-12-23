import pytest
from answer_fixtures import make_request, sample_doc, sample_pages

from app.settings import load_settings
from pipelines.answer.citations import verify_citations
from pipelines.answer.code_guard import CodeBlock
from pipelines.answer.final_block import FinalBlockSplitter, parse_final_block
from pipelines.answer.graph import AnswerDeps, build_answer_graph, run_answer
from pipelines.answer.gray_review import build_review_prompt, parse_verdict, spec_terms
from pipelines.answer.memory import build_summary_prompt
from pipelines.answer.prompt import RetrievalPrompt, build_answer_prompt, build_retrieval_prompt
from pipelines.answer.rewrite import build_rewrite_prompt
from pipelines.answer.schemas import FINAL_BLOCK_MARKER, HistoryTurn, MemoryEvent
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.factory import build_llm_clients
from pipelines.llm.fake_script import default_fake_reply
from pipelines.llm.types import ChatMessage, Prompt
from pipelines.retrieval.search import AtlasChunkSearch

PAGES = sample_pages()
DOC = sample_doc(PAGES)


def reply_text(question: str, history: list[HistoryTurn] | None = None) -> tuple[str, str]:
    request = make_request(question=question, history=history or [])
    return reply_to(build_answer_prompt(request, PAGES, DOC))


def retrieval_prompt(question: str, *refs: str) -> RetrievalPrompt:
    by_ref = {p.ref: p for p in PAGES}
    return build_retrieval_prompt(
        make_request(question=question),
        [by_ref[ref] for ref in refs],
        PAGES,
        change_log_max_tokens=600,
        chars_per_token=3.0,
    )


def reply_to(prompt: Prompt) -> tuple[str, str]:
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


def test_retrieval_answer_cites_a_passage() -> None:
    built = retrieval_prompt("Phí chiếm chỗ của phiên 90 phút là bao nhiêu?", "s8", "s5")
    _, raw = reply_to(built.prompt)
    block = parse_final_block(raw)
    result = verify_citations(block.sources, built.allowed_pages, DOC, min_ratio=0.9)
    assert block.status == "answered" and len(result.kept) >= 1 and result.dropped == 0


def test_retrieval_answer_scores_only_the_words_of_the_question() -> None:
    question = "Được include thư viện nào?"
    _, raw = reply_to(retrieval_prompt(question, "s8", "s19").prompt)
    block = parse_final_block(raw)
    assert [source.ref for source in block.sources] == ["s19"]
    assert block.title == question


def test_retrieval_answer_can_cite_the_change_log() -> None:
    _, raw = reply_to(retrieval_prompt("Bản phát hành lần đầu ngày nào?", "s19").prompt)
    assert [source.ref for source in parse_final_block(raw).sources] == ["s26"]


def test_aux_route_echoes_the_question_to_rewrite() -> None:
    history = [HistoryTurn(id="a1", role="user", content="Câu hỏi mới: câu cũ")]
    prompt = build_rewrite_prompt("Thế còn 95 phút?", history, "", keep_turns=4)
    reply = default_fake_reply("aux", prompt)
    assert "".join(reply.chunks) == "Thế còn 95 phút?" and reply.model == "fake-aux"


@pytest.mark.parametrize(
    ("lines", "expected"),
    [
        (("int a = startMinute;", "int b = a;", "int c = b;", "int d = c;"), "block"),
        (("int a = 1;", "int b = f(a);", "int c = b;", "int d = c;"), "block"),
        (("int a = startMinuteX;", "int b = a;", "int c = b;", "int d = c;"), "allow"),
        (("std::vector<int> v;", "v.push_back(1);", "v.push_back(2);", "v.clear();"), "allow"),
    ],
)
def test_aux_route_reviews_code_by_the_names_of_the_spec(
    lines: tuple[str, ...], expected: str
) -> None:
    prompt = build_review_prompt(
        CodeBlock(lines, True, "cpp"),
        question="startMinute là gì?",
        section_titles=["3.2. Nhiệm vụ 2"],
        protected_identifiers=["f"],
        terms=spec_terms(PAGES),
    )
    reply = default_fake_reply("aux", prompt)
    verdict = parse_verdict("".join(reply.chunks))
    assert verdict is not None and verdict.verdict == expected
    assert reply.model == "fake-aux"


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

    deps = AnswerDeps(
        kb=kb,
        llm=llm,
        tracer=NoopTracer(),
        settings=settings,
        embedder=FakeEmbedder(),
        chunk_search=AtlasChunkSearch(db["kbchunks"], num_candidates=100),
    )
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
