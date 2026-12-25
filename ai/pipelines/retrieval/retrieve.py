"""Truy xuất các đơn vị của đề liên quan tới một câu hỏi: định danh mục, vector, full-text, RRF."""

import asyncio
from collections.abc import Sequence
from dataclasses import dataclass

from app.settings import Settings
from pipelines.answer.scrub import scrub_pii
from pipelines.kb.store import KbDocument, KbPage
from pipelines.kb.tokens import estimate_tokens
from pipelines.llm.embedding import Embedder
from pipelines.llm.errors import ProviderError
from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE, query_embedding_text
from pipelines.retrieval.expand import expand_units
from pipelines.retrieval.fusion import rrf
from pipelines.retrieval.search import ChunkHit, ChunkSearch, SearchUnavailable, chunk_filter
from pipelines.retrieval.section_refs import extract_mentions, match_mentions


@dataclass(frozen=True)
class RetrievalSettings:
    branch_k: int
    top_k: int
    rrf_k: int
    context_token_budget: int
    chars_per_token: float


def retrieval_settings(s: Settings) -> RetrievalSettings:
    return RetrievalSettings(
        branch_k=s.retrieval_branch_k,
        top_k=s.retrieval_top_k,
        rrf_k=s.retrieval_rrf_k,
        context_token_budget=s.retrieval_context_token_budget,
        chars_per_token=s.token_chars_per_token,
    )


@dataclass(frozen=True)
class RetrievalResult:
    passages: tuple[KbPage, ...]
    chunk_refs: tuple[str, ...]
    identifier_refs: tuple[str, ...]
    vector_hits: int
    text_hits: int
    context_tokens: int


class RetrievalUnavailable(Exception):
    """`reason`: `index_not_ready`, `search_failed`, `embedding_failed`, `embedding_model_mismatch`,
    `embedding_recipe_mismatch`."""

    def __init__(self, reason: str, *, retryable: bool) -> None:
        super().__init__(reason)
        self.reason = reason
        self.retryable = retryable


async def _search_both(
    query: str,
    doc: KbDocument,
    *,
    embedder: Embedder,
    search: ChunkSearch,
    branch_k: int,
) -> tuple[list[ChunkHit], list[ChunkHit]]:
    if not await search.ready():
        raise SearchUnavailable("index_not_ready")
    flt = chunk_filter(doc)
    stored_models = await search.embedding_models(flt)
    if not stored_models:
        raise SearchUnavailable("index_not_ready")
    if stored_models != {embedder.model}:
        raise RetrievalUnavailable("embedding_model_mismatch", retryable=False)
    stored_recipe = await search.embedding_recipe(flt)
    if stored_recipe is None:  # lượt vừa bị thay giữa hai lần đọc
        raise SearchUnavailable("index_not_ready")
    if stored_recipe != EMBEDDING_RECIPE:
        raise RetrievalUnavailable("embedding_recipe_mismatch", retryable=False)
    (query_vector,) = await embedder.embed([query_embedding_text(query)])
    vector_hits, text_hits = await asyncio.gather(
        search.vector(query_vector, flt, branch_k), search.text(query, flt, branch_k)
    )
    if not vector_hits:
        # lượt đã vào index thì nhánh vector luôn có hit; rỗng nghĩa là chưa tìm được (M2a-14)
        raise SearchUnavailable("index_not_ready")
    return vector_hits, text_hits


async def retrieve(
    query: str,
    doc: KbDocument,
    pages: Sequence[KbPage],
    *,
    embedder: Embedder,
    search: ChunkSearch,
    settings: RetrievalSettings,
) -> RetrievalResult:
    q = scrub_pii(query)
    identifier_refs = match_mentions(extract_mentions(q), pages)
    try:
        vector_hits, text_hits = await _search_both(
            q, doc, embedder=embedder, search=search, branch_k=settings.branch_k
        )
    except SearchUnavailable as err:
        raise RetrievalUnavailable(err.reason, retryable=True) from err
    except ProviderError as err:
        raise RetrievalUnavailable("embedding_failed", retryable=err.retryable) from err

    ref_of = {h.chunk_id: h.ref for h in (*vector_hits, *text_hits)}
    fused = rrf(
        [[h.chunk_id for h in vector_hits], [h.chunk_id for h in text_hits]], k=settings.rrf_k
    )
    chunk_refs = tuple(dict.fromkeys(ref_of[chunk_id] for chunk_id, _ in fused[: settings.top_k]))
    passages = expand_units(
        chunk_refs,
        pages,
        named_refs=identifier_refs,
        budget_tokens=settings.context_token_budget,
        chars_per_token=settings.chars_per_token,
    )
    return RetrievalResult(
        passages=tuple(passages),
        chunk_refs=chunk_refs,
        identifier_refs=tuple(identifier_refs),
        vector_hits=len(vector_hits),
        text_hits=len(text_hits),
        context_tokens=sum(estimate_tokens(p.text, settings.chars_per_token) for p in passages),
    )
