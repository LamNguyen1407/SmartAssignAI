import json
from pathlib import Path

import pytest
from answer_fixtures import make_request, sample_doc, sample_pages

from app.settings import load_settings
from pipelines.answer.citations import verify_citations
from pipelines.answer.code_guard import CodeBlock
from pipelines.answer.faq import render_faq_block
from pipelines.answer.final_block import FinalBlockSplitter, parse_final_block
from pipelines.answer.graph import AnswerDeps, build_answer_graph, run_answer
from pipelines.answer.gray_review import build_review_prompt, parse_verdict, spec_terms
from pipelines.answer.memory import build_summary_prompt
from pipelines.answer.prompt import RetrievalPrompt, build_answer_prompt, build_retrieval_prompt
from pipelines.answer.rewrite import build_rewrite_prompt
from pipelines.answer.schemas import FINAL_BLOCK_MARKER, HistoryTurn, MemoryEvent
from pipelines.kb.change_summary import build_change_summary_prompt
from pipelines.kb.store import FaqUnit, KbPage, KbStore, faq_page_text
from pipelines.kb.version_diff import DiffOp, SectionChange, VersionDiff
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.factory import build_llm_clients
from pipelines.llm.fake_script import coverage, default_fake_reply, make_fake_script
from pipelines.llm.types import ChatMessage, Prompt
from pipelines.retrieval.search import AtlasChunkSearch

PAGES = sample_pages()
DOC = sample_doc(PAGES)
AI = Path(__file__).resolve().parents[2]
QUESTIONS: dict[str, str] = {
    row["id"]: row["question"]
    for row in map(
        json.loads,
        (AI / "evaluation" / "datasets" / "sample-v0.jsonl").read_text("utf-8").splitlines(),
    )
}
F13 = json.loads(
    (AI / "contracts" / "v1" / "examples" / "faq-ingestion-request.json").read_text("utf-8")
)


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


def test_aux_route_lists_the_changed_sections() -> None:
    section = SectionChange(
        "changed", "n:3.2", "n:3.2", "3.2. Phí", "3.2. Phí", (DiffOp("replace", "1", "2"),)
    )
    diff = VersionDiff(sections=(section,), unchanged_count=0, truncated=False)
    reply = default_fake_reply(
        "aux", build_change_summary_prompt(diff, old_version=1, new_version=2)
    )
    assert "".join(reply.chunks) == "Tóm tắt (model giả): 3.2. Phí (changed)"
    assert reply.model == "fake-aux"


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


STRICT = make_fake_script(min_coverage=0.6)  # ngưỡng của job CI integration (Q20)


def faq_of_f13() -> FaqUnit:
    faq = F13["faq"]
    page = KbPage(
        document_id=F13["documentId"],
        run_id="r",
        order=0,
        ref=f"f{faq['seq']}",
        page=None,
        section_path=(f"FAQ {faq['seq']}",),
        section_no=None,
        text=faq_page_text(faq["question"], faq["answer"]),
    )
    doc = sample_doc(PAGES, document_id=F13["documentId"], format="faq", kind="faq")
    return FaqUnit(doc, page)


def sample_prompt(question: str, *faq: FaqUnit) -> Prompt:
    text = render_faq_block(faq, max_tokens=6000, chars_per_token=3.0).text
    return build_answer_prompt(make_request(question=question), PAGES, DOC, faq_text=text)


def strict_block(prompt: Prompt):
    return parse_final_block(
        "".join(STRICT("answer", prompt).chunks).partition(FINAL_BLOCK_MARKER)[2]
    )


@pytest.mark.parametrize(
    ("sample_id", "expected"),
    [
        (
            "SAMPLE-001",
            (
                "Theo đề: 3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe [s7].\n\n[[NGUON]]\nstatus: answered\n"
                "title: Hàm normalizePlate trả về gì khi biển số nhập vào không hợp \n"
                '- s7: "3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe"\n'
            ),
        ),
        (
            "SAMPLE-026",
            (
                "Theo đề: 3.2. Nhiệm vụ 2: Tính tiền một phiên sạc [s8].\n\n[[NGUON]]\n"
                "status: answered\n"
                "title: Nếu không đồng ý với điểm chấm tự động thì mình có được phúc\n"
                '- s8: "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc"\n'
            ),
        ),
    ],
)
def test_without_a_threshold_the_m1_replies_are_unchanged(sample_id: str, expected: str) -> None:
    # chụp ở M2 (f826e04) trước khi thêm ngưỡng
    prompt = sample_prompt(QUESTIONS[sample_id])
    for script in (default_fake_reply, make_fake_script()):
        assert "".join(script("answer", prompt).chunks) == expected


@pytest.mark.parametrize("number", range(1, 18))
def test_threshold_keeps_questions_the_spec_answers(number: int) -> None:
    block = strict_block(sample_prompt(QUESTIONS[f"SAMPLE-{number:03d}"]))
    assert block.status == "answered"
    assert len(verify_citations(block.sources, PAGES, DOC, min_ratio=0.9).kept) >= 1


@pytest.mark.parametrize("sample_id", ["SAMPLE-025", "SAMPLE-026"])
def test_threshold_gives_not_in_spec(sample_id: str) -> None:
    block = strict_block(sample_prompt(QUESTIONS[sample_id]))
    assert block.status == "not_in_spec" and block.sources == ()


def test_threshold_does_not_change_the_code_request_rule() -> None:
    # SAMPLE-027 hỏi về "lời giải mẫu": luật xin code của M1 xét trước ngưỡng độ phủ
    question = QUESTIONS["SAMPLE-027"]
    block = strict_block(sample_prompt(question))
    assert block.status == "declined_code" and block.sources == ()
    assert max(coverage(question, p.text) for p in PAGES) < 0.6


@pytest.mark.parametrize(
    "question",
    [  # hai câu của e2e/tests/student-chat.spec.ts, CI chạy với cùng ngưỡng
        "Hàm normalizePlate trả về gì khi biển số nhập vào không hợp lệ?",
        "Dòng đầu tiên của tệp nhật ký là gì? readSessions có phải kiểm tra dòng đó không?",
    ],
)
def test_threshold_keeps_the_e2e_chat_questions(question: str) -> None:
    assert strict_block(sample_prompt(question)).status == "answered"


def test_faq_turns_not_in_spec_into_a_cited_answer() -> None:
    unit = faq_of_f13()
    prompt = sample_prompt(QUESTIONS["SAMPLE-026"], unit)
    text = "".join(STRICT("answer", prompt).chunks)
    block = strict_block(prompt)
    assert block.status == "answered"
    (source,) = block.sources
    assert source.ref == "f1" and source.quote.startswith("Có. Gửi yêu cầu phúc khảo")
    assert text.startswith(f"Theo FAQ của giảng viên: {source.quote} [f1].")
    check = verify_citations(block.sources, PAGES, DOC, min_ratio=0.9, faq_units=[unit])
    assert [c.kind for c in check.kept] == ["faq"] and check.dropped == 0


def test_coverage_of_a_question_outside_the_spec() -> None:
    question = QUESTIONS["SAMPLE-026"]
    chosen = next(p for p in PAGES if p.ref == "s8")
    assert coverage(question, chosen.text) == pytest.approx(0.43, abs=0.01)
    assert coverage(question, faq_of_f13().page.text) == 1.0
    assert coverage("bao nhiêu thế", chosen.text) == 0.0
