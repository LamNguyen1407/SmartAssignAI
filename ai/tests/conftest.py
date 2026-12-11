import asyncio
import os
import uuid
from collections.abc import AsyncIterator
from dataclasses import replace
from datetime import UTC

import pytest
from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase

from app.settings import Settings, load_settings

BASE_ENV = {
    "AI_SERVICE_TOKEN": "t" * 40,
    "MONGODB_URI": "mongodb://127.0.0.1:27017/?directConnection=true",
    "MONGODB_DB": "unused",
    "LLM_PROVIDER": "fake",
}


def make_settings(**overrides: object) -> Settings:
    return replace(load_settings(BASE_ENV), **overrides)


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


def _required() -> bool:
    return os.environ.get("REQUIRE_MONGO_TESTS") == "1"


@pytest.fixture(scope="session")
def mongo_uri() -> str:
    uri = os.environ.get("MONGODB_TEST_URI", "").strip()
    if not uri:
        if _required():
            pytest.fail("MONGODB_TEST_URI chưa đặt mà REQUIRE_MONGO_TESTS=1")
        pytest.skip("MONGODB_TEST_URI chưa đặt")

    async def ping() -> None:
        client = AsyncMongoClient(uri, serverSelectionTimeoutMS=500)
        try:
            await client.admin.command("ping")
        finally:
            await client.close()

    try:
        asyncio.run(ping())
    except Exception:  # noqa: BLE001
        pytest.fail("MONGODB_TEST_URI không kết nối được tới MongoDB")
    return uri


@pytest.fixture
async def db(mongo_uri: str) -> AsyncIterator[AsyncDatabase]:
    client = AsyncMongoClient(mongo_uri, tz_aware=True, tzinfo=UTC)
    database = client[f"t_{uuid.uuid4().hex[:12]}"]
    try:
        yield database
    finally:
        await client.drop_database(database.name)
        await client.close()


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if os.environ.get("MONGODB_TEST_URI", "").strip() or _required():
        return
    skip = pytest.mark.skip(reason="MONGODB_TEST_URI chưa đặt")
    for item in items:
        if "mongo" in item.keywords:
            item.add_marker(skip)
