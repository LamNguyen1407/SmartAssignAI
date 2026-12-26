"""Đồ thị LangGraph của pipeline trả lời và `run_answer` (C9, C14, M2b-11).

`load_scope` chọn chế độ; `full_context` đi thẳng tới `generate`, `retrieval` đi qua `rewrite_query`
(khi có lịch sử) và `retrieve`. Mọi bước tới `final` dùng chung một hạn, đặt ở `load_scope`.
"""

import asyncio
import logging
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from typing import Any, TypedDict

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph

from app.logging import error_fields, log_event
from app.settings import Settings
from app.tracing import TraceHandle, Tracer
from pipelines.answer.citations import resolve_status, verify_citations
from pipelines.answer.code_guard import CodeBlock, CodeGuard
from pipelines.answer.faq import FaqBlock, render_faq_block
from pipelines.answer.final_block import FinalBlockSplitter, parse_final_block
from pipelines.answer.gray_review import GrayZoneReviewer, ReviewOutcome, spec_terms
from pipelines.answer.memory import plan_summary, summarize
from pipelines.answer.mode import Mode, select_mode
from pipelines.answer.prompt import build_answer_prompt, build_retrieval_prompt
from pipelines.answer.rewrite import rewrite_question
from pipelines.answer.schemas import (
    EMPTY_ANSWER_VI,
    AnswerChecks,
    AnswerEvent,
    AnswerRequest,
    DeltaEvent,
    ErrorEvent,
    FinalEvent,
    RetrievalView,
    StepEvent,
    usage_view,
)
from pipelines.kb.store import KbDocument, KbPage, KbStore
from pipelines.kb.tokens import estimate_tokens
from pipelines.llm.embedding import Embedder
from pipelines.llm.factory import LlmClients
from pipelines.llm.types import (
    DeadlineExceeded,
    GenerationOptions,
    LlmUnavailable,
    Prompt,
    StreamInterrupted,
    Usage,
    merge_usage,
)
from pipelines.retrieval.retrieve import (
    RetrievalResult,
    RetrievalUnavailable,
    retrieval_settings,
    retrieve,
)
from pipelines.retrieval.search import ChunkSearch, SearchUnavailable

logger = logging.getLogger("ai.answer")

_DONE = object()
MAX_REVIEW_SECTIONS = 60


class SpecNotFound(Exception):
    """Không có đề hiệu lực cho cặp `specDocumentId` và `assignmentId` của request."""


@dataclass(frozen=True)
class AnswerDeps:
    kb: KbStore
    llm: LlmClients
    tracer: Tracer
    settings: Settings
    embedder: Embedder
    chunk_search: ChunkSearch
    clock: Callable[[], float] = time.monotonic


class AnswerState(TypedDict, total=False):
    req: AnswerRequest
    handle: TraceHandle
    doc: KbDocument
    pages: list[KbPage]
    faq: FaqBlock
    deadline: float
    mode: Mode
    query: str
    retrieval: RetrievalResult | None
    prompt: Prompt
    allowed_pages: tuple[KbPage, ...]
    unit_refs: tuple[str, ...]
    extra_usage: list[Usage]
    answer: str
    raw_block: str
    usage: Usage
    replaced: int
    reviewed: int
    empty: bool


def _options(settings: Settings) -> GenerationOptions:
    return GenerationOptions(
        max_output_tokens=settings.max_answer_tokens,
        temperature=settings.llm_temperature,
        thinking=settings.llm_thinking,  # type: ignore[arg-type]
    )


def build_answer_graph(deps: AnswerDeps) -> Any:
    settings = deps.settings
    reviewer = GrayZoneReviewer(
        deps.llm.aux,
        GenerationOptions(
            max_output_tokens=settings.gray_review_max_tokens,
            temperature=settings.llm_temperature,
            thinking=settings.aux_thinking,  # type: ignore[arg-type]
        ),
        timeout_s=settings.gray_review_timeout_s,
        clock=deps.clock,
    )

    async def load_scope(state: AnswerState) -> AnswerState:
        write = get_stream_writer()
        write(("step", StepEvent(name="load_scope")))
        req, handle = state["req"], state["handle"]
        deadline = deps.clock() + settings.answer_deadline_s
        with handle.span("load_scope"):
            doc = await deps.kb.get_document(req.spec_document_id)
            if doc is None or doc.kind != "spec" or doc.assignment_id != req.assignment_id:
                raise SpecNotFound
            pages = await deps.kb.load_active_pages(doc.document_id)
            if not pages:
                raise SpecNotFound
            faq = render_faq_block(
                await deps.kb.load_active_faq_units(doc.assignment_id, doc.version),
                max_tokens=settings.faq_prompt_max_tokens,
                chars_per_token=settings.token_chars_per_token,
            )
        if faq.omitted:
            log_event(
                logger,
                "faq_units_omitted",
                assignmentId=doc.assignment_id,
                omitted=faq.omitted,
                included=len(faq.included),
            )
        faq_tokens = estimate_tokens(faq.text, settings.token_chars_per_token)
        return {
            "doc": doc,
            "pages": pages,
            "faq": faq,
            "deadline": deadline,
            "mode": select_mode(
                doc,
                req.mode_override,
                budget_tokens=settings.full_context_token_budget - faq_tokens,
            ),
            "query": req.question,
            "retrieval": None,
            "allowed_pages": tuple(pages),
            "extra_usage": [],
        }

    def after_scope(state: AnswerState) -> str:
        if state["mode"] == "full_context":
            return "generate"
        return "rewrite_query" if state["req"].history else "retrieve"

    async def rewrite_query(state: AnswerState) -> AnswerState:
        write = get_stream_writer()
        write(("step", StepEvent(name="rewrite_query")))
        handle = state["handle"]
        with handle.span("rewrite_query"):
            result = await rewrite_question(
                state["req"],
                deps.llm.aux,
                GenerationOptions(
                    max_output_tokens=settings.rewrite_max_tokens,
                    temperature=settings.llm_temperature,
                    thinking=settings.aux_thinking,  # type: ignore[arg-type]
                ),
                deadline=min(state["deadline"], deps.clock() + settings.rewrite_deadline_s),
                keep_turns=settings.rewrite_keep_turns,
            )
            # lời gọi lỗi vẫn tính số lần thử, nhưng không có model nào để ghi vào trace
            if result.usage.model:
                handle.generation("rewrite_query", result.usage.model, result.usage)
        if result.failure is not None:
            log_event(logger, "rewrite_failed", failure=result.failure)
        return {"query": result.query, "extra_usage": [*state["extra_usage"], result.usage]}

    async def retrieve_passages(state: AnswerState) -> AnswerState:
        write = get_stream_writer()
        write(("step", StepEvent(name="retrieve")))
        handle = state["handle"]
        with handle.span("retrieve"):
            try:
                async with asyncio.timeout(max(0.0, state["deadline"] - deps.clock())):
                    result = await retrieve(
                        state["query"],
                        state["doc"],
                        state["pages"],
                        embedder=deps.embedder,
                        search=deps.chunk_search,
                        settings=retrieval_settings(settings),
                    )
            except TimeoutError as error:
                raise DeadlineExceeded from error
            built = build_retrieval_prompt(
                state["req"],
                result.passages,
                state["pages"],
                change_log_max_tokens=settings.retrieval_change_log_max_tokens,
                chars_per_token=settings.token_chars_per_token,
                faq_text=state["faq"].text,
            )
            fields: dict[str, object] = {
                "vectorHits": result.vector_hits,
                "textHits": result.text_hits,
                "identifierRefs": list(result.identifier_refs),
                "unitRefs": list(built.unit_refs),
                "contextTokens": result.context_tokens,
            }
            log_event(logger, "retrieval_done", **fields)
            handle.event("retrieval", fields)
        return {
            "retrieval": result,
            "prompt": built.prompt,
            "allowed_pages": built.allowed_pages,
            "unit_refs": built.unit_refs,
        }

    async def review_code(state: AnswerState, block: CodeBlock) -> ReviewOutcome:
        write = get_stream_writer()
        write(("step", StepEvent(name="review_code")))
        req, handle, pages = state["req"], state["handle"], state["pages"]
        titles = dict.fromkeys(p.section_path[-1] for p in pages if p.section_path)
        with handle.span("review_code"):
            result = await reviewer.review(
                block,
                question=req.question,
                section_titles=list(titles)[:MAX_REVIEW_SECTIONS],
                protected_identifiers=req.policy.protected_identifiers,
                terms=spec_terms(pages),
                deadline=state["deadline"],
            )
            # như rewrite_query: lời gọi lỗi không có model nào để ghi vào trace
            if result.usage.model:
                handle.generation("review_code", result.usage.model, result.usage)
        log_event(
            logger,
            "code_block_reviewed",
            outcome=result.outcome,
            allowed=result.allowed,
            lines=sum(1 for line in block.lines if line.strip()),
            fenced=block.fenced,
            latencyMs=round(result.latency_ms),
            model=result.usage.model or None,
        )
        return result

    async def generate(state: AnswerState) -> AnswerState:
        write = get_stream_writer()
        write(("step", StepEvent(name="generate")))
        req, handle = state["req"], state["handle"]
        deltas: list[str] = []
        review_usage: list[Usage] = []

        def emit(text: str) -> None:
            if text:
                deltas.append(text)
                write(("delta", DeltaEvent(text=text)))

        async def release(text: str) -> None:
            emit(text)
            while guard.pending is not None:
                result = await review_code(state, guard.pending)
                review_usage.append(result.usage)
                emit(guard.resolve(result.allowed))

        with handle.span("generate"):
            if state["mode"] == "retrieval":
                prompt = state["prompt"]
            else:
                prompt = build_answer_prompt(
                    req, state["pages"], state["doc"], faq_text=state["faq"].text
                )
            splitter = FinalBlockSplitter()
            guard = CodeGuard(
                req.policy,
                gray_min_lines=settings.gray_min_lines if settings.gray_review_enabled else None,
            )
            stream = deps.llm.answer.stream(prompt, _options(settings), deadline=state["deadline"])
            try:
                async for chunk in stream:
                    prose = splitter.feed(chunk)
                    if prose:
                        await release(guard.feed(prose))
            finally:
                await stream.aclose()
            tail, raw_block = splitter.finish()
            await release(guard.feed(tail) if tail else "")
            await release(guard.finish())
            empty = not "".join(deltas).strip()
            if empty:
                emit(EMPTY_ANSWER_VI)
            handle.generation("answer", stream.usage.model, stream.usage)
            for replacement in guard.replacements:
                fields = {
                    "reason": replacement.reason,
                    "lines": replacement.lines,
                    "fenced": replacement.fenced,
                    "inline": replacement.inline,
                }
                log_event(logger, "code_block_replaced", **fields)
                handle.event("code_block_replaced", dict(fields))
        return {
            "answer": "".join(deltas),
            "raw_block": raw_block,
            "usage": stream.usage,
            "extra_usage": [*state["extra_usage"], *review_usage],
            "replaced": len(guard.replacements),
            "reviewed": guard.reviewed,
            "empty": empty,
        }

    async def verify(state: AnswerState) -> AnswerState:
        write = get_stream_writer()
        write(("step", StepEvent(name="verify_citations")))
        req, handle, faq = state["req"], state["handle"], state["faq"]
        with handle.span("verify_citations"):
            block = parse_final_block(state["raw_block"])
            # So mờ là việc của CPU: chạy ở luồng khác để không chặn các câu trả lời đang stream.
            check = await asyncio.to_thread(
                verify_citations,
                block.sources,
                state["allowed_pages"],
                state["doc"],
                min_ratio=settings.citation_min_ratio,
                faq_units=faq.included,
            )
            status = resolve_status(block.status, len(check.kept))
            if state["empty"]:
                status = "low_confidence"
            result = state["retrieval"]
            final = FinalEvent(
                status=status,  # type: ignore[arg-type]
                answer=state["answer"],
                citations=list(check.kept),
                mode=state["mode"],
                usage=usage_view(merge_usage(state["usage"], *state["extra_usage"])),
                trace_id=handle.trace_id,
                suggested_title=None if req.history else block.title,
                checks=AnswerChecks(
                    citations_dropped=check.dropped,
                    code_blocks_replaced=state["replaced"],
                    code_blocks_reviewed=state["reviewed"],
                    faq_units=len(faq.included),
                    faq_units_omitted=faq.omitted,
                ),
                retrieval=None
                if result is None
                else RetrievalView(
                    chunk_refs=list(result.chunk_refs),
                    unit_refs=list(state["unit_refs"]),
                    identifier_refs=list(result.identifier_refs),
                ),
            )
        write(("final", final))
        log_event(
            logger,
            "answer_finished",
            status=status,
            blocksReviewed=state["reviewed"],
            blocksReplaced=state["replaced"],
        )
        return {}

    async def summarize_memory(state: AnswerState) -> AnswerState:
        write = get_stream_writer()
        req, handle = state["req"], state["handle"]
        plan = plan_summary(
            req.history,
            budget_tokens=settings.history_token_budget,
            keep_turns=settings.history_keep_turns,
            chars_per_token=settings.token_chars_per_token,
        )
        if plan is None:
            return {}
        try:
            with handle.span("summarize_memory"):
                event = await summarize(
                    plan,
                    req.history_summary,
                    deps.llm.aux,
                    _options(settings),
                    deadline=deps.clock() + settings.summary_deadline_s,
                )
                handle.generation("summary", event.usage.model, _to_usage(event))
        except Exception as error:  # noqa: BLE001 - tóm tắt lỗi không được làm hỏng lượt đã trả lời
            log_event(logger, "memory_summary_failed", errorType=type(error).__name__)
            return {}
        write(("memory", event))
        return {}

    graph = StateGraph(AnswerState)
    graph.add_node("load_scope", load_scope)
    graph.add_node("rewrite_query", rewrite_query)
    graph.add_node("retrieve", retrieve_passages)
    graph.add_node("generate", generate)
    graph.add_node("verify_citations", verify)
    graph.add_node("summarize_memory", summarize_memory)
    graph.add_edge(START, "load_scope")
    graph.add_conditional_edges(
        "load_scope", after_scope, ["rewrite_query", "retrieve", "generate"]
    )
    graph.add_edge("rewrite_query", "retrieve")
    graph.add_edge("retrieve", "generate")
    graph.add_edge("generate", "verify_citations")
    graph.add_edge("verify_citations", "summarize_memory")
    graph.add_edge("summarize_memory", END)
    return graph.compile()


def _to_usage(event: Any) -> Usage:
    view = event.usage
    return Usage(
        input_tokens=view.input_tokens,
        output_tokens=view.output_tokens,
        cached_tokens=view.cached_tokens,
        thinking_tokens=view.thinking_tokens,
        llm_calls=view.llm_calls,
        model=view.model,
        provider=view.provider,
    )


def _cause_fields(error: RetrievalUnavailable) -> dict[str, object]:
    """Loại và mã của lỗi gốc; không ghi message vì có thể chứa host hay văn bản."""
    cause = error.__cause__
    if isinstance(cause, SearchUnavailable):
        cause = cause.__cause__
    return {
        "causeType": type(cause).__name__ if cause else None,
        "causeCode": getattr(cause, "code", None),
        "causeStatus": getattr(cause, "status", None),
    }


def _error_event(error: Exception) -> ErrorEvent:
    if isinstance(error, SpecNotFound):
        return ErrorEvent(
            code="spec_not_found", message="Không tìm thấy đề của bài tập này.", retryable=False
        )
    if isinstance(error, LlmUnavailable | StreamInterrupted):
        log_event(
            logger, "answer_failed", code="provider_unavailable", errorType=type(error).__name__
        )
        return ErrorEvent(
            code="provider_unavailable",
            message="Nhà cung cấp mô hình đang không phản hồi.",
            retryable=True,
        )
    if isinstance(error, RetrievalUnavailable):
        log_event(
            logger,
            "retrieval_unavailable",
            reason=error.reason,
            retryable=error.retryable,
            **_cause_fields(error),
        )
        return ErrorEvent(
            code="retrieval_unavailable",
            message="Chưa tìm được đoạn đề liên quan, vui lòng thử lại.",
            retryable=error.retryable,
        )
    if isinstance(error, DeadlineExceeded):
        log_event(logger, "answer_failed", code="deadline_exceeded")
        return ErrorEvent(
            code="deadline_exceeded", message="Quá thời gian xử lý câu hỏi.", retryable=True
        )
    logger.error(
        "answer_failed", extra={"fields": {"code": "internal_error", **error_fields(error)}}
    )
    return ErrorEvent(code="internal_error", message="Lỗi nội bộ.", retryable=True)


async def run_answer(
    req: AnswerRequest, deps: AnswerDeps, graph: Any
) -> AsyncIterator[AnswerEvent]:
    """Chạy đồ thị trong task riêng và chuyển sự kiện qua hàng đợi.

    Dưới `fastapi.sse` (cancel scope của anyio) LangGraph không huỷ node khi người duyệt bị huỷ
    (spike ai-llm LG4); task riêng bị `cancel()` một lần trong `finally` (không `await`) thì huỷ
    được, nhờ đó stream nhà cung cấp đóng và `summarize_memory` không chạy.
    """
    queue: asyncio.Queue[object] = asyncio.Queue()

    async def pump() -> None:
        try:
            with deps.tracer.answer_trace(req.request_id, req.user_ref) as handle:
                state: AnswerState = {"req": req, "handle": handle}
                async for event in graph.astream(state, stream_mode="custom"):
                    queue.put_nowait(event)
        except Exception as error:  # noqa: BLE001 - đổi thành sự kiện error bên dưới
            queue.put_nowait(error)
        finally:
            queue.put_nowait(_DONE)

    task = asyncio.get_running_loop().create_task(pump())
    try:
        while (item := await queue.get()) is not _DONE:
            if isinstance(item, Exception):
                yield ("error", _error_event(item))
                return
            yield item  # type: ignore[misc]
    finally:
        if not task.done():
            task.cancel()
