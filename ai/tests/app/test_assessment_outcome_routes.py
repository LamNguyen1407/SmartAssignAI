import copy
import json
import unicodedata
from pathlib import Path

import httpx
import pytest
from bson import ObjectId
from conftest import make_settings

from app.api import create_app
from app.deps import Deps, build_deps, close_deps

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

HEADERS = {"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"}
EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
SELF_CHECK = json.loads((EXAMPLES / "assessment-request.json").read_text("utf-8"))
REQUEST = json.loads((EXAMPLES / "assessment-request-assessment-mode.json").read_text("utf-8"))
DONE = json.loads((EXAMPLES / "job-assessment-mode-succeeded.json").read_text("utf-8"))


@pytest.fixture
async def deps(db, mongo_uri):
    built = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    yield built
    await close_deps(built)


@pytest.fixture
async def client(deps: Deps):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(create_app(deps=deps)), base_url="http://t", headers=HEADERS
    ) as c:
        yield c


async def test_accepts_criteria_and_outcomes(deps: Deps, client: httpx.AsyncClient) -> None:
    first = await client.post("/v1/assessments", json=REQUEST)
    again = await client.post("/v1/assessments", json=REQUEST)
    assert (first.status_code, again.status_code) == (202, 202)
    assert first.json() == again.json()
    job = await deps.db.jobs.find_one({"_id": ObjectId(first.json()["jobId"])})
    assert job["payload"] == {**REQUEST, "requestId": "req-12345678"}
    assert await deps.db.jobs.count_documents({}) == 1


async def test_unknown_references_are_rejected(deps: Deps, client: httpx.AsyncClient) -> None:
    for code, patch in (
        ("unknown_outcome", {"outcomeCodes": ["CĐR9"]}),
        ("unknown_test_group", {"config": {"groups": ["65f0c0ffee000000000e0009"]}}),
    ):
        body = copy.deepcopy(REQUEST)
        body["criteria"][2].update(patch)
        r = await client.post("/v1/assessments", json=body)
        assert r.status_code == 422 and r.json()["code"] == code
        assert r.json()["message"]
    assert await deps.db.jobs.count_documents({}) == 0


async def test_nfd_outcome_code_is_invalid(deps: Deps, client: httpx.AsyncClient) -> None:
    body = copy.deepcopy(REQUEST)
    body["outcomes"][0]["code"] = unicodedata.normalize("NFD", "CĐỘ1")
    r = await client.post("/v1/assessments", json=body)
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
    assert await deps.db.jobs.count_documents({}) == 0


async def test_request_without_outcome_fields_is_unchanged(
    deps: Deps, client: httpx.AsyncClient
) -> None:
    r = await client.post("/v1/assessments", json=SELF_CHECK)
    assert r.status_code == 202
    job = await deps.db.jobs.find_one({"_id": ObjectId(r.json()["jobId"])})
    assert job["payload"] == {**SELF_CHECK, "requestId": "req-12345678"}


async def test_result_is_hidden_until_the_job_succeeds(
    deps: Deps, client: httpx.AsyncClient
) -> None:
    job_id = (await client.post("/v1/assessments", json=REQUEST)).json()["jobId"]
    key = {"_id": ObjectId(job_id)}
    partial = {**DONE["result"], "criteria": [], "outcomes": [], "review": None}
    await deps.db.jobs.update_one(key, {"$set": {"stage": "review", "result": partial}})
    waiting = (await client.get(f"/v1/jobs/{job_id}")).json()
    assert (waiting["status"], waiting["stage"], waiting["result"]) == ("queued", "review", None)

    done = {"status": "succeeded", "stage": "done", "attempts": 1, "result": DONE["result"]}
    await deps.db.jobs.update_one(key, {"$set": done})
    body = (await client.get(f"/v1/jobs/{job_id}")).json()
    ignored = {"jobId", "createdAt", "updatedAt"}
    assert body.keys() == DONE.keys()
    assert {k: v for k, v in body.items() if k not in ignored} == {
        k: v for k, v in DONE.items() if k not in ignored
    }
