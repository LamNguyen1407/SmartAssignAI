"""Phụ thuộc dùng chung của `ai-api` và `ai-worker`."""

from dataclasses import dataclass
from datetime import UTC

from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase

from app.settings import Settings
from pipelines.kb.store import KbStore


@dataclass
class Deps:
    settings: Settings
    client: AsyncMongoClient
    db: AsyncDatabase
    kb: KbStore


async def build_deps(settings: Settings, *, create_indexes: bool = True) -> Deps:
    client = AsyncMongoClient(settings.mongodb_uri, tz_aware=True, tzinfo=UTC)
    db = client[settings.mongodb_db]
    deps = Deps(settings=settings, client=client, db=db, kb=KbStore(db))
    if create_indexes:
        try:
            await deps.kb.ensure_indexes()
        except BaseException:
            await client.close()
            raise
    return deps


async def close_deps(deps: Deps) -> None:
    await deps.client.close()
