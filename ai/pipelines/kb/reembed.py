"""Nhúng lại chunk của đề đã nạp khi công thức nhúng đổi; đọc chữ đã lưu, không đọc file gốc (C19)."""

import asyncio
from dataclasses import dataclass

from pipelines.kb.store import KbStore
from pipelines.llm.embedding import Embedder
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
) -> ReembedResult | None:
    """Nhúng tối đa `limit` chunk cũ của lượt hiệu lực; `None` khi tài liệu không có lượt nào.

    Ghi sau mỗi lô: nhà cung cấp lỗi giữa chừng thì lần gọi sau chỉ làm nốt phần còn cũ.
    """
    document = await kb.get_document(document_id)
    if document is None:
        return None
    run_id = document.active_run_id
    chunks, stale = await kb.count_chunks(document_id, run_id)
    if dry_run or stale == 0:
        return ReembedResult(chunks, stale, 0, stale)
    todo = await kb.stale_chunks(document_id, run_id, limit)
    updated = 0
    for start in range(0, len(todo), batch_size):
        if start:
            await asyncio.sleep(batch_interval_s)
        batch = todo[start : start + batch_size]
        vectors = await embedder.embed(
            [document_embedding_text(c.context_note, c.text) for c in batch]
        )
        for chunk, vector in zip(batch, vectors, strict=True):
            updated += await kb.set_embedding(
                chunk.chunk_id, vector, embedder.model, EMBEDDING_RECIPE
            )
    _, remaining = await kb.count_chunks(document_id, run_id)
    return ReembedResult(chunks, stale, updated, remaining)
