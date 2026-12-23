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
from pipelines.answer.schemas import AnswerRequest
from pipelines.kb.store import KbStore
from pipelines.llm.embedding import FakeEmbedder
from pipelines.llm.factory import build_llm_clients
from pipelines.retrieval.search import AtlasChunkSearch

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
    embedder = FakeEmbedder()
    chunk_search = AtlasChunkSearch(db["kbchunks"], num_candidates=100)
    return Deps(
        settings=settings,
        client=client,
        db=db,
        kb=kb,
        queue=_queue(db),
        files=GridFsFileSource(db, "documents"),
        embedder=embedder,
        llm=llm,
        tracer=NoopTracer(),
        answer_graph=build_answer_graph(
            AnswerDeps(
                kb=kb,
                llm=llm,
                tracer=NoopTracer(),
                settings=settings,
                embedder=embedder,
                chunk_search=chunk_search,
            )
        ),
        chunk_search=chunk_search,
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


async def _unreadable_body():
    raise AssertionError("middleware không được đọc body")
    yield b""  # pragma: no cover


@pytest.mark.anyio
@pytest.mark.parametrize("path", ["/v1/ingestions", "/v1/answers/stream", "/v1/jobs/query"])
async def test_token_is_checked_before_the_body_is_parsed(path: str) -> None:
    deps = _unreachable_deps()
    headers = {"X-Request-Id": "req-12345678", "Content-Type": "application/json"}
    async with _client(create_app(deps=deps)) as c:
        r = await c.post(path, content=b"{not json", headers=headers)
    await deps.client.close()
    assert r.status_code == 401 and r.json()["code"] == "unauthorized"


@pytest.mark.anyio
async def test_unauthenticated_body_is_never_read() -> None:
    deps = _unreachable_deps()
    headers = {"X-Request-Id": "req-12345678", "Content-Length": str(1 << 30)}
    async with _client(create_app(deps=deps)) as c:
        r = await c.post("/v1/answers/stream", content=_unreadable_body(), headers=headers)
    await deps.client.close()
    assert r.status_code == 401 and r.json()["code"] == "unauthorized"
    assert r.headers["X-Request-Id"] == "req-12345678"


@pytest.mark.anyio
async def test_body_far_above_any_k5_request_is_413_without_reading_it() -> None:
    deps = _unreachable_deps()
    headers = {**AUTH, "Content-Length": str(64 << 20)}
    async with _client(create_app(deps=deps)) as c:
        r = await c.post("/v1/answers/stream", content=_unreadable_body(), headers=headers)
    await deps.client.close()
    assert r.status_code == 413 and r.json()["code"] == "payload_too_large"
    assert r.headers["X-Request-Id"] == "req-12345678"


def _largest_answer_request() -> bytes:
    # mọi chuỗi tự do ở độ dài tối đa của K5; json escape "\x01" thành 6 byte, trường hợp xấu nhất
    worst = "\x01"
    body = {
        "requestId": "r" * 128,
        "assignmentId": "0" * 24,
        "specDocumentId": "1" * 24,
        "question": worst * 2000,
        "history": [
            {"id": worst * 64, "role": "assistant", "content": worst * 20_000} for _ in range(40)
        ],
        "historySummary": worst * 20_000,
        "userRef": "a" * 64,
        "policy": {"protectedIdentifiers": ["_" + "ệ" * 63] * 200, "maxCodeLines": 200},
        "modeOverride": "full_context",
    }
    raw = json.dumps(body, ensure_ascii=False).encode()
    AnswerRequest.model_validate_json(raw)
    return raw


@pytest.mark.anyio
async def test_largest_valid_answer_request_is_not_rejected_for_size() -> None:
    deps = _unreachable_deps()
    raw = _largest_answer_request()
    headers = {**AUTH, "Content-Type": "application/json"}
    async with _client(_app_with_test_route(deps)) as c:
        r = await c.post("/v1/echo", content=raw, headers=headers)
    await deps.client.close()
    # /v1/echo chỉ nhận `question: int`: 422 nghĩa là body đã qua middleware tới bước validate
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
