"""Phụ thuộc dùng chung của `ai-api` và `ai-worker`."""

import logging
from dataclasses import dataclass
from datetime import UTC
from typing import Any

from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import PyMongoError

from app.logging import log_event
from app.settings import Settings
from app.tracing import Tracer, build_tracer
from jobs.ingestion import FileSource, GridFsFileSource
from jobs.queue import JobQueue
from pipelines.answer.graph import AnswerDeps, build_answer_graph
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import Embedder, build_embedder
from pipelines.llm.factory import LlmClients, build_llm_clients
from pipelines.retrieval.indexes import EMBEDDING_DIMS, ensure_search_indexes
from pipelines.retrieval.search import AtlasChunkSearch, ChunkSearch

logger = logging.getLogger("ai.deps")


@dataclass
class Deps:
    settings: Settings
    client: AsyncMongoClient
    db: AsyncDatabase
    kb: KbStore
    queue: JobQueue
    files: FileSource
    embedder: Embedder
    llm: LlmClients
    tracer: Tracer
    answer_graph: Any
    chunk_search: ChunkSearch


async def build_deps(settings: Settings, *, create_indexes: bool = True) -> Deps:
    client = AsyncMongoClient(settings.mongodb_uri, tz_aware=True, tzinfo=UTC)
    db = client[settings.mongodb_db]
    kb = KbStore(db)
    llm = build_llm_clients(settings)
    tracer = build_tracer(settings)
    embedder = build_embedder(settings)
    chunk_search = AtlasChunkSearch(
        db["kbchunks"], num_candidates=settings.retrieval_num_candidates
    )
    deps = Deps(
        settings=settings,
        client=client,
        db=db,
        kb=kb,
        queue=JobQueue(
            db, lease_s=settings.ingest_lease_s, max_attempts=settings.ingest_max_attempts
        ),
        files=GridFsFileSource(db, settings.gridfs_bucket),
        embedder=embedder,
        llm=llm,
        tracer=tracer,
        answer_graph=build_answer_graph(
            AnswerDeps(
                kb=kb,
                llm=llm,
                tracer=tracer,
                settings=settings,
                embedder=embedder,
                chunk_search=chunk_search,
            )
        ),
        chunk_search=chunk_search,
    )
    if create_indexes:
        try:
            await deps.kb.ensure_indexes()
            await deps.queue.ensure_indexes()
            await _scrub_canceled_faq(deps.queue)
            await _ensure_search_indexes(db)
        except BaseException:
            await client.close()
            raise
    return deps


async def _scrub_canceled_faq(queue: JobQueue) -> None:
    """Dọn chữ của FAQ gỡ trước M6; lỗi không chặn khởi động, lần khởi động sau dọn tiếp."""
    try:
        await queue.scrub_canceled_payloads()
    except PyMongoError as error:
        code = getattr(error, "code", None) or type(error).__name__
        log_event(logger, "canceled_faq_scrub_failed", code=code)


async def _ensure_search_indexes(db: AsyncDatabase) -> None:
    """Atlas từ chối (hết hạn mức index) không chặn khởi động: `full_context` không cần index."""
    try:
        states = await ensure_search_indexes(db["kbchunks"], dims=EMBEDDING_DIMS)
    except PyMongoError as error:
        code = getattr(error, "code", None) or type(error).__name__
        log_event(logger, "search_index_ensure_failed", code=code)
        return
    for state in states:
        if state.matches is False:  # không tự sửa index: chỉ báo để người vận hành dựng lại
            log_event(logger, "search_index_mismatch", name=state.name)


async def close_deps(deps: Deps) -> None:
    deps.tracer.flush()
    await deps.client.close()
