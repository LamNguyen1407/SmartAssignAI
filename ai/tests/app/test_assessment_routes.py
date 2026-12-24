import asyncio
import copy
import json
import logging
from pathlib import Path

import httpx
import pytest
from conftest import make_settings
from fastapi import FastAPI

from app.api import create_app
from app.deps import Deps, build_deps, close_deps
from app.schemas import IngestionResultView

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

HEADERS = {"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"}
EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
REQUEST = json.loads((EXAMPLES / "assessment-request.json").read_text("utf-8"))
RESULT = json.loads((EXAMPLES / "job-assessment-succeeded.json").read_text("utf-8"))["result"]
INGESTION = json.loads((EXAMPLES / "ingestion-request.json").read_text("utf-8"))
INGESTION_RESULT = json.loads((EXAMPLES / "job-succeeded.json").read_text("utf-8"))["result"]


def client_for(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://t", headers=HEADERS
    )


@pytest.fixture
async def deps(db, mongo_uri):
    built = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    yield built
    await close_deps(built)


async def test_accepts_and_is_idempotent(deps: Deps, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="ai.assessments"):
        async with client_for(create_app(deps=deps)) as c:
            first = await c.post("/v1/assessments", json=REQUEST)
            assert first.status_code == 202 and first.json().keys() == {"jobId"}
            again = await asyncio.gather(
                *(c.post("/v1/assessments", json=REQUEST) for _ in range(5))
            )
    assert {r.status_code for r in again} == {202}
    assert {r.json()["jobId"] for r in again} == {first.json()["jobId"]}
    assert await deps.db.jobs.count_documents({"type": "assessment"}) == 1
    events = [r.fields for r in caplog.records if r.getMessage() == "assessment_enqueued"]
    assert events[0] == {
        "jobId": first.json()["jobId"],
        "submissionId": REQUEST["submissionId"],
        "created": True,
    }
    assert [e["created"] for e in events] == [True] + [False] * 5


async def test_concurrent_first_requests_create_one_job(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        responses = await asyncio.gather(
            *(c.post("/v1/assessments", json=REQUEST) for _ in range(5))
        )
    assert {r.status_code for r in responses} == {202}
    assert len({r.json()["jobId"] for r in responses}) == 1
    assert await deps.db.jobs.count_documents({"type": "assessment"}) == 1


async def test_hidden_group_rejected_for_self_check(deps: Deps) -> None:
    body = copy.deepcopy(REQUEST)
    body["testGroups"][0]["visibility"] = "hidden"
    async with client_for(create_app(deps=deps)) as c:
        rejected = await c.post("/v1/assessments", json=body)
        assert rejected.status_code == 422
        assert rejected.json()["code"] == "hidden_tests_not_allowed"
        assert await deps.db.jobs.count_documents({}) == 0
        accepted = await c.post("/v1/assessments", json={**body, "mode": "assessment"})
        assert accepted.status_code == 202


@pytest.mark.parametrize("patch", [{"compileCommand": "g++ a.cpp"}, {"unexpected": 1}])
async def test_invalid_body(deps: Deps, patch: dict) -> None:
    async with client_for(create_app(deps=deps)) as c:
        r = await c.post("/v1/assessments", json={**REQUEST, **patch})
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"


@pytest.mark.parametrize("token", [None, "Bearer x"])
async def test_requires_the_service_token(deps: Deps, token: str | None) -> None:
    headers = {"X-Request-Id": "req-12345678"} | ({"Authorization": token} if token else {})
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(create_app(deps=deps)), base_url="http://t"
    ) as c:
        r = await c.post("/v1/assessments", json=REQUEST, headers=headers)
    assert r.status_code == 401 and r.json()["code"] == "unauthorized"
    assert await deps.db.jobs.count_documents({}) == 0


async def test_payload_carries_request_id(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        await c.post("/v1/assessments", json=REQUEST)
    job = await deps.db.jobs.find_one({"type": "assessment"})
    assert job["payload"] == {**REQUEST, "requestId": "req-12345678"}


async def test_job_view_for_assessment(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        job_id = (await c.post("/v1/assessments", json=REQUEST)).json()["jobId"]
        queued = (await c.get(f"/v1/jobs/{job_id}")).json()
        assert queued["type"] == "assessment" and queued["result"] is None
        assert queued["submissionId"] == REQUEST["submissionId"]
        assert queued["documentId"] is None
        claimed = await deps.queue.claim(types=("assessment",))
        assert claimed is not None and await deps.queue.complete(claimed, RESULT)
        done = (await c.get(f"/v1/jobs/{job_id}")).json()
        assert done["status"] == "succeeded" and done["stage"] == "done"
        assert done["result"] == RESULT


async def test_ingestion_job_view_has_null_submission(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        job_id = (await c.post("/v1/ingestions", json=INGESTION)).json()["jobId"]
        claimed = await deps.queue.claim(types=("ingestion",))
        assert claimed is not None and await deps.queue.complete(claimed, INGESTION_RESULT)
        body = (await c.get(f"/v1/jobs/{job_id}")).json()
    assert body["submissionId"] is None and body["documentId"] == INGESTION["documentId"]
    # job nạp trước M5 không có `outcomes`: đọc ra danh sách rỗng, mọi khoá khác giữ nguyên
    suggestions = {**INGESTION_RESULT["suggestions"], "outcomes": []}
    # hai khoá của M3 luôn có mặt, null khi không so phiên bản
    assert body["result"] == {
        **INGESTION_RESULT,
        "suggestions": suggestions,
        "versionDiff": None,
        "changeSummaryDraft": None,
    }
    IngestionResultView.model_validate(body["result"])


async def test_job_stats(deps: Deps) -> None:
    app = create_app(deps=deps)
    async with client_for(app) as c:
        empty = await c.get("/v1/job-stats")
        assert empty.status_code == 200 and empty.json() == {"counts": []}
        await c.post("/v1/assessments", json=REQUEST)
        await c.post("/v1/ingestions", json=INGESTION)
        counts = (await c.get("/v1/job-stats")).json()["counts"]
        unauthorized = await c.get("/v1/job-stats", headers={"Authorization": "Bearer x"})
    assert unauthorized.status_code == 401
    assert [(i["type"], i["status"], i["count"]) for i in counts] == [
        ("assessment", "queued", 1),
        ("ingestion", "queued", 1),
    ]
    example = json.loads((EXAMPLES / "job-stats.json").read_text("utf-8"))["counts"][0]
    assert all(item.keys() == example.keys() for item in counts)
    assert all(item["oldestCreatedAt"].endswith("Z") for item in counts)
