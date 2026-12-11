import json
import logging

import httpx
import pytest
from conftest import make_settings
from fastapi import APIRouter, Depends, FastAPI
from pydantic import BaseModel
from pymongo import AsyncMongoClient

from app.api import create_app
from app.auth import require_service_token
from app.deps import Deps
from app.logging import JsonFormatter
from app.tracing import NoopTracer
from jobs.ingestion import GridFsFileSource
from jobs.queue import JobQueue
from pipelines.answer.graph import AnswerDeps, build_answer_graph
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.factory import build_llm_clients

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}", "X-Request-Id": "req-12345678"}


def _queue(db) -> JobQueue:
    return JobQueue(db, lease_s=300, max_attempts=3)


def _client(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://t")


class Body(BaseModel):
    question: int


def _app_with_test_route(deps: Deps) -> FastAPI:
    app = create_app(settings=deps.settings, deps=deps)
    router = APIRouter(prefix="/v1", dependencies=[Depends(require_service_token)])

    @router.post("/echo")
    async def echo(body: Body) -> dict:
        return {"ok": True}

    app.include_router(router)
    return app


def _deps(client: AsyncMongoClient) -> Deps:
    db = client["x"]
    settings = make_settings()
    kb = KbStore(db)
    llm = build_llm_clients(settings)
    return Deps(
        settings=settings,
        client=client,
        db=db,
        kb=kb,
        queue=_queue(db),
        files=GridFsFileSource(db, "documents"),
        embedder=FakeEmbedder(),
        llm=llm,
        tracer=NoopTracer(),
        answer_graph=build_answer_graph(
            AnswerDeps(kb=kb, llm=llm, tracer=NoopTracer(), settings=settings)
        ),
    )


def _unreachable_deps() -> Deps:
    client = AsyncMongoClient("mongodb://127.0.0.1:1", serverSelectionTimeoutMS=200)
    return _deps(client)


class _Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.setFormatter(JsonFormatter())
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(self.format(record))


@pytest.mark.mongo
@pytest.mark.anyio
async def test_health_ok_without_token(mongo_uri: str) -> None:
    client = AsyncMongoClient(mongo_uri)
    deps = _deps(client)
    async with _client(create_app(deps=deps)) as c:
        r = await c.get("/health")
    await client.close()
    assert r.status_code == 200 and r.json() == {"status": "ok"}


@pytest.mark.anyio
async def test_health_503_when_mongo_unreachable() -> None:
    deps = _unreachable_deps()
    async with _client(create_app(deps=deps)) as c:
        r = await c.get("/health")
    await deps.client.close()
    assert r.status_code == 503


@pytest.mark.anyio
async def test_v1_requires_bearer_token() -> None:
    deps = _unreachable_deps()
    async with _client(_app_with_test_route(deps)) as c:
        r = await c.post("/v1/echo", json={"question": 1}, headers={"X-Request-Id": "req-12345678"})
        assert r.status_code == 401 and r.json()["code"] == "unauthorized"
        bad = {"Authorization": "Bearer wrong", "X-Request-Id": "req-12345678"}
        r = await c.post("/v1/echo", json={"question": 1}, headers=bad)
        assert r.status_code == 401
    await deps.client.close()


@pytest.mark.anyio
async def test_v1_requires_request_id() -> None:
    deps = _unreachable_deps()
    async with _client(_app_with_test_route(deps)) as c:
        r = await c.post(
            "/v1/echo", json={"question": 1}, headers={"Authorization": f"Bearer {TOKEN}"}
        )
        assert r.status_code == 400 and r.json()["code"] == "missing_request_id"
        r = await c.post("/v1/echo", json={"question": 1}, headers=AUTH)
        assert r.status_code == 200
        assert r.headers["X-Request-Id"] == "req-12345678"
    await deps.client.close()


@pytest.mark.anyio
async def test_no_headers_at_all_is_401_not_400() -> None:
    deps = _unreachable_deps()
    async with _client(_app_with_test_route(deps)) as c:
        r = await c.post("/v1/echo", json={"question": 1})
        assert r.status_code == 401 and r.json()["code"] == "unauthorized"
    await deps.client.close()


@pytest.mark.anyio
async def test_log_line_is_json_with_request_id() -> None:
    deps = _unreachable_deps()
    handler = _Capture()
    root = logging.getLogger()
    root.addHandler(handler)
    try:
        async with _client(_app_with_test_route(deps)) as c:
            await c.post("/v1/echo", json={"question": 1}, headers=AUTH)
    finally:
        root.removeHandler(handler)
    await deps.client.close()
    parsed = [json.loads(line) for line in handler.lines if line.startswith("{")]
    ours = [p for p in parsed if p["event"] == "http_request"]
    assert ours and all(p["requestId"] == "req-12345678" for p in ours)
    assert not any(TOKEN in line for line in handler.lines)


@pytest.mark.anyio
async def test_validation_error_body_has_no_input() -> None:
    deps = _unreachable_deps()
    handler = _Capture()
    root = logging.getLogger()
    root.addHandler(handler)
    marker = "SECRET-QUESTION-123"
    try:
        async with _client(_app_with_test_route(deps)) as c:
            r = await c.post("/v1/echo", json={"question": marker, "extra": marker}, headers=AUTH)
    finally:
        root.removeHandler(handler)
    await deps.client.close()
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
    assert marker not in r.text
    assert not any(marker in line for line in handler.lines)
