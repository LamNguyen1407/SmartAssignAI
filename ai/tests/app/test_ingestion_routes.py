import asyncio
import json
import uuid
from pathlib import Path

import httpx
import pytest
from conftest import make_settings
from fastapi import FastAPI

from app.api import create_app
from app.deps import Deps, build_deps, close_deps

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

TOKEN = "t" * 40
HEADERS = {"Authorization": f"Bearer {TOKEN}", "X-Request-Id": "req-12345678"}
EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
F1 = json.loads((EXAMPLES / "ingestion-request.json").read_text("utf-8"))
F13 = json.loads((EXAMPLES / "faq-ingestion-request.json").read_text("utf-8"))
DOC = F1["documentId"]


def client_for(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://t", headers=HEADERS
    )


@pytest.fixture
async def deps(db, mongo_uri):
    settings = make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name)
    built = await build_deps(settings)
    yield built
    await close_deps(built)


async def test_post_ingestion_is_idempotent_and_get_returns_queued(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        first = await c.post("/v1/ingestions", json=F1)
        second = await c.post("/v1/ingestions", json=F1)
        assert first.status_code == 202 and second.status_code == 202
        assert first.json() == second.json()
        job_id = first.json()["jobId"]
        got = await c.get(f"/v1/jobs/{job_id}")
        assert got.status_code == 200
        body = got.json()
        assert body["status"] == "queued" and body["documentId"] == DOC
        assert body["type"] == "ingestion" and body["result"] is None and body["error"] is None


@pytest.mark.parametrize(
    "patch",
    [
        {"format": "pptx"},
        {"kind": "faq"},
        {"unexpected": 1},
        {"storageId": "xyz"},
        {"version": 0},
        {"context": {"courseName": "", "assignmentTitle": "t"}},
    ],
)
async def test_invalid_ingestion_bodies_are_422(deps: Deps, patch: dict) -> None:
    async with client_for(create_app(deps=deps)) as c:
        r = await c.post("/v1/ingestions", json={**F1, **patch})
        assert r.status_code == 422 and r.json()["code"] == "invalid_request"


async def test_faq_request_accepted_and_idempotent(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        first = await c.post("/v1/ingestions", json=F13)
        second = await c.post("/v1/ingestions", json=F13)
        assert first.status_code == 202 and second.status_code == 202
        assert first.json() == second.json()
    job = await deps.queue.get(first.json()["jobId"])
    assert job is not None and job.document_id == F13["documentId"]
    assert job.payload == F13 and job.payload["kind"] == "faq"


async def _assert_rejected(deps: Deps, body: dict) -> None:
    async with client_for(create_app(deps=deps)) as c:
        r = await c.post("/v1/ingestions", json=body)
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
    assert await deps.db.jobs.count_documents({}) == 0


async def test_faq_request_rejects_spec_fields(deps: Deps) -> None:
    await _assert_rejected(deps, {**F13, "storageId": F1["storageId"]})


async def test_faq_question_too_long(deps: Deps) -> None:
    await _assert_rejected(deps, {**F13, "faq": {**F13["faq"], "question": "a" * 2001}})


@pytest.mark.parametrize("seq", [0, 10000])
async def test_faq_seq_out_of_range(deps: Deps, seq: int) -> None:
    await _assert_rejected(deps, {**F13, "faq": {**F13["faq"], "seq": seq}})


async def test_unknown_kind_rejected(deps: Deps) -> None:
    await _assert_rejected(deps, {**F13, "kind": "starter"})


async def test_job_lookup_errors_and_query(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        job_id = (await c.post("/v1/ingestions", json=F1)).json()["jobId"]
        missing = await c.get("/v1/jobs/665f0000000000000000ffff")
        assert missing.status_code == 404 and missing.json()["code"] == "job_not_found"
        malformed = await c.get("/v1/jobs/x")
        assert malformed.status_code == 404 and malformed.json()["code"] == "job_not_found"
        q = await c.post("/v1/jobs/query", json={"ids": [job_id, "665f0000000000000000ffff", "x"]})
        assert q.status_code == 200 and [j["jobId"] for j in q.json()["jobs"]] == [job_id]
        assert (await c.post("/v1/jobs/query", json={"ids": []})).status_code == 422
        assert (await c.post("/v1/jobs/query", json={"ids": ["a"] * 101})).status_code == 422


async def test_delete_document_cancels_running_job_and_is_terminal(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        job_id = (await c.post("/v1/ingestions", json=F1)).json()["jobId"]
        claimed = await deps.queue.claim(types=("ingestion",))
        assert claimed is not None
        deleted = await c.delete(f"/v1/documents/{DOC}")
        assert deleted.status_code == 204
        job = (await c.get(f"/v1/jobs/{job_id}")).json()
        assert job["status"] == "failed" and job["error"]["code"] == "canceled"
        assert await deps.db.kbpages.count_documents({}) == 0
        assert (await c.delete(f"/v1/documents/{DOC}")).status_code == 204
        again = await c.post("/v1/ingestions", json=F1)
        assert again.status_code == 202 and again.json()["jobId"] == job_id
        assert (await c.get(f"/v1/jobs/{job_id}")).json()["error"]["code"] == "canceled"


async def test_delete_of_a_malformed_id_writes_nothing(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        assert (await c.delete("/v1/documents/khong-phai-id")).status_code == 204
    assert await deps.db.jobs.count_documents({}) == 0


async def test_routes_require_token(deps: Deps) -> None:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(create_app(deps=deps)), base_url="http://t"
    ) as c:
        r = await c.post("/v1/ingestions", json=F1, headers={"X-Request-Id": "req-12345678"})
        assert r.status_code == 401


async def test_lifespan_creates_indexes(mongo_uri: str) -> None:
    name = f"t_{uuid.uuid4().hex[:12]}"
    app = create_app(settings=make_settings(mongodb_uri=mongo_uri, mongodb_db=name))
    async with app.router.lifespan_context(app):
        info = await app.state.deps.db.jobs.index_information()
        assert any(i.get("unique") and i["key"] == [("idempotencyKey", 1)] for i in info.values())
        await app.state.deps.client.drop_database(name)


async def test_lifespan_fails_when_mongo_unreachable() -> None:
    uri = "mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200"
    app = create_app(settings=make_settings(mongodb_uri=uri, mongodb_db="x"))
    with pytest.raises(Exception):  # noqa: B017
        async with app.router.lifespan_context(app):
            pass


async def test_concurrent_ingestion_requests_create_one_job(mongo_uri: str) -> None:
    name = f"t_{uuid.uuid4().hex[:12]}"
    app = create_app(settings=make_settings(mongodb_uri=mongo_uri, mongodb_db=name))
    async with app.router.lifespan_context(app):
        async with client_for(app) as c:
            responses = await asyncio.gather(*(c.post("/v1/ingestions", json=F1) for _ in range(5)))
        assert {r.status_code for r in responses} == {202}
        assert len({r.json()["jobId"] for r in responses}) == 1
        assert await app.state.deps.db.jobs.count_documents({}) == 1
        await app.state.deps.client.drop_database(name)
