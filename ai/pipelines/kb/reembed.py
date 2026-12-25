"""Nhúng lại chunk của đề đã nạp khi công thức hoặc model nhúng đổi (C19).

Đọc chữ đã lưu, không đọc file gốc.
"""

import asyncio
from dataclasses import dataclass

from pipelines.kb.store import KbStore
from pipelines.llm.embedding import Embedder, FakeEmbedder
from pipelines.llm.errors import ProviderError
from pipelines.retrieval.embedding_text import EMBEDDING_RECIPE, document_embedding_text

MAX_REEMBED_CHUNKS = 200  # một lần gọi


@dataclass(frozen=True)
class ReembedResult:
    chunks: int
    stale: int  # lúc bắt đầu
    updated: int
    remaining: int


async def reembed_document(
    kb: KbStore,
    embedder: Embedder,
    document_id: str,
    *,
    dry_run: bool,
    limit: int = MAX_REEMBED_CHUNKS,
    batch_size: int = 16,
    batch_interval_s: float = 0.0,
    budget_s: float | None = None,
) -> ReembedResult | None:
    """Nhúng tối đa `limit` chunk cũ của lượt hiệu lực; `None` khi tài liệu không có lượt nào.

    Ghi sau mỗi lô: nhà cung cấp lỗi giữa chừng thì lần gọi sau chỉ làm nốt phần còn cũ. Hết
    `budget_s` thì dừng và trả phần đã làm; chưa xong lô nào thì là lỗi `timeout`.
    """
    loop = asyncio.get_running_loop()
    deadline = None if budget_s is None else loop.time() + budget_s
    document = await kb.get_document(document_id)
    if document is None:
        return None
    run_id = document.active_run_id
    chunks, stale = await kb.count_chunks(document_id, run_id, embedder.model)
    if dry_run or stale == 0:
        return ReembedResult(chunks, stale, 0, stale)
    todo = await kb.stale_chunks(document_id, run_id, embedder.model, limit)
    if embedder.model == FakeEmbedder.model and any(
        c.embedding_model != embedder.model for c in todo
    ):
        # `LLM_PROVIDER=fake` đặt nhầm: không ghi vector giả đè lên vector thật
        raise ProviderError("fake", "fake_embedder_refused", retryable=False)
    updated = 0
    for start in range(0, len(todo), batch_size):
        batch = todo[start : start + batch_size]
        try:
            async with asyncio.timeout_at(deadline):
                if start:
                    await asyncio.sleep(batch_interval_s)
                vectors = await embedder.embed(
                    [document_embedding_text(c.context_note, c.text) for c in batch]
                )
        except TimeoutError as err:
            if start == 0:
                raise ProviderError("embedding", "timeout", retryable=True) from err
            break
        for chunk, vector in zip(batch, vectors, strict=True):
            updated += await kb.set_embedding(
                chunk.chunk_id, vector, embedder.model, EMBEDDING_RECIPE
            )
    _, remaining = await kb.count_chunks(document_id, run_id, embedder.model)
    return ReembedResult(chunks, stale, updated, remaining)
