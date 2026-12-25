import json
import logging
from pathlib import Path

import httpx
import pytest
from conftest import make_settings
from fastapi import FastAPI

from app.api import create_app
from app.deps import Deps, build_deps, close_deps
from app.logging import JsonFormatter

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

HEADERS = {"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"}
EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
REQUEST = json.loads((EXAMPLES / "assessment-request.json").read_text("utf-8"))
SUB = REQUEST["submissionId"]


def client_for(app: FastAPI, headers: dict[str, str] = HEADERS) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://t", headers=headers
    )


@pytest.fixture
async def deps(db, mongo_uri):
    built = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    yield built
    await close_deps(built)


async def test_erases_the_job_and_can_be_repeated(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        job_id = (await c.post("/v1/assessments", json=REQUEST)).json()["jobId"]
        for _ in range(2):
            erased = await c.delete(f"/v1/assessments/{SUB}")
            assert erased.status_code == 204 and erased.content == b""
        assert (await c.get(f"/v1/jobs/{job_id}")).status_code == 404
    assert await deps.db.jobs.count_documents({}) == 0


async def test_running_job_is_erased_and_its_result_is_dropped(deps: Deps) -> None:
    async with client_for(create_app(deps=deps)) as c:
        await c.post("/v1/assessments", json=REQUEST)
        claimed = await deps.queue.claim(types=("assessment",))
        assert claimed is not None
        assert (await c.delete(f"/v1/assessments/{SUB}")).status_code == 204
    assert await deps.queue.complete(claimed, {"score": 1}) is False
    assert await deps.db.jobs.count_documents({}) == 0


@pytest.mark.parametrize("submission_id", ["65f0c0ffee000000000affff", "khong-phai-id"])
async def test_unknown_or_malformed_id_is_204(deps: Deps, submission_id: str) -> None:
    async with client_for(create_app(deps=deps)) as c:
        await c.post("/v1/assessments", json=REQUEST)
        assert (await c.delete(f"/v1/assessments/{submission_id}")).status_code == 204
    assert await deps.db.jobs.count_documents({}) == 1


async def test_needs_the_service_token(deps: Deps) -> None:
    app = create_app(deps=deps)
    async with client_for(app) as c:
        await c.post("/v1/assessments", json=REQUEST)
    async with client_for(app, {"X-Request-Id": "req-12345678"}) as c:
        assert (await c.delete(f"/v1/assessments/{SUB}")).status_code == 401
    assert await deps.db.jobs.count_documents({}) == 1


async def test_log_does_not_name_the_submission(
    deps: Deps, caplog: pytest.LogCaptureFixture
) -> None:
    await deps.queue.enqueue_assessment(SUB, {})
    app = create_app(deps=deps)
    with caplog.at_level(logging.INFO):
        async with client_for(app) as c:
            await c.delete(f"/v1/assessments/{SUB}")
        async with client_for(app, {"X-Request-Id": "req-12345678"}) as c:
            await c.delete(f"/v1/assessments/{SUB}")
    ours = [r for r in caplog.records if r.name.startswith("ai.")]
    assert [r.fields["deleted"] for r in ours if r.getMessage() == "assessment_erased"] == [1]
    assert [r.fields["status"] for r in ours if r.getMessage() == "http_request"] == [204, 401]
    assert SUB not in "".join(JsonFormatter().format(r) for r in ours)


async def test_post_overtaken_by_the_erase_is_refused_for_good(
    deps: Deps, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """NestJS chỉ coi 400, 413, 422 là từ chối hẳn; mã khác thì nó giữ bài `queued` và gửi lại."""
    await deps.queue.enqueue_assessment(SUB, {})
    jobs = deps.db.jobs

    class ErasedBeforeRead:
        """Lệnh xoá chen vào giữa lúc báo trùng khoá và lúc đọc lại job."""

        def __getattr__(self, name: str):
            return getattr(jobs, name)

        async def find_one(self, *args):
            await jobs.delete_many({"submissionId": SUB})
            return await jobs.find_one(*args)

    monkeypatch.setattr(deps.queue, "_jobs", ErasedBeforeRead())
    async with client_for(create_app(deps=deps)) as c:
        with caplog.at_level(logging.INFO):
            refused = await c.post("/v1/assessments", json=REQUEST)
    assert refused.status_code == 422 and refused.json()["code"] == "job_not_found"
    assert await jobs.count_documents({}) == 0
    ours = [r for r in caplog.records if r.name.startswith("ai.")]
    assert SUB not in refused.text + "".join(JsonFormatter().format(r) for r in ours)
