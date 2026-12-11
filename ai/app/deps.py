"""Phụ thuộc dùng chung của `ai-api` và `ai-worker`."""

from dataclasses import dataclass
from datetime import UTC

from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase

from app.settings import Settings
from jobs.queue import JobQueue
from pipelines.kb.store import KbStore


@dataclass
class Deps:
    settings: Settings
    client: AsyncMongoClient
    db: AsyncDatabase
    kb: KbStore
    queue: JobQueue


async def build_deps(settings: Settings, *, create_indexes: bool = True) -> Deps:
    client = AsyncMongoClient(settings.mongodb_uri, tz_aware=True, tzinfo=UTC)
    db = client[settings.mongodb_db]
    deps = Deps(
        settings=settings,
        client=client,
        db=db,
        kb=KbStore(db),
        queue=JobQueue(
            db, lease_s=settings.ingest_lease_s, max_attempts=settings.ingest_max_attempts
        ),
    )
    if create_indexes:
        try:
            await deps.kb.ensure_indexes()
            await deps.queue.ensure_indexes()
        except BaseException:
            await client.close()
            raise
    return deps


async def close_deps(deps: Deps) -> None:
    await deps.client.close()
