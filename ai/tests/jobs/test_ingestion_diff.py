import logging

import httpx
import pytest
from conftest import make_settings
from test_ingestion import DOC, STORAGE, Harness, payload
from version_fixtures import sample_v10, sample_v11

import jobs.ingestion
from app.api import create_app
from app.deps import build_deps, close_deps
from app.schemas import job_view
from jobs.queue import INGESTION_STAGES
from pipelines.llm.client import LlmClient
from pipelines.llm.errors import ProviderError
from pipelines.llm.factory import build_llm_client
from pipelines.llm.fake import FakeReply
from pipelines.llm.fake_script import make_fake_script
from pipelines.llm.types import ModelRoute

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

OLD = DOC
NEW = "665f00000000000000000102"
OLD_STORAGE = "665f00000000000000000402"


def fake_client(script=None) -> LlmClient:
    return build_llm_client(
        [ModelRoute("fake", "aux")],
        gemini_api_key=None,
        groq_api_key=None,
        first_token_timeout_s=5,
        idle_timeout_s=5,
        fake_script=script or make_fake_script(),
    )


def new_version(**overrides: object) -> dict:
    return payload(**{"documentId": NEW, "version": 2, "previousDocumentId": OLD, **overrides})


async def with_old_version(db) -> Harness:
    h = Harness(db)
    h.files.files = {STORAGE: sample_v11().encode(), OLD_STORAGE: sample_v10().encode()}
    old = await h.run(payload(version=1, storageId=OLD_STORAGE))
    assert old.status == "succeeded", old.error
    return h


def codes(result: dict) -> list[str]:
    return [w["code"] for w in result["warnings"]]


async def test_new_version_has_diff_and_draft(db, monkeypatch: pytest.MonkeyPatch) -> None:
    h = await with_old_version(db)
    stages: list[str] = []
    heartbeat = h.queue.heartbeat

    async def recording(claimed, stage: str) -> bool:
        stages.append(stage)
        return await heartbeat(claimed, stage)

    monkeypatch.setattr(h.queue, "heartbeat", recording)
    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client())
    assert job.status == "succeeded" and job.stage == "done", job.error
    diff = job.result["versionDiff"]
    assert (diff["previousDocumentId"], diff["previousVersion"]) == (OLD, 1)
    assert "n:3.2" in [s["newKey"] for s in diff["sections"]]
    assert diff["unchangedCount"] == 22
    draft = job.result["changeSummaryDraft"]
    assert draft["text"].startswith("Tóm tắt (model giả): ") and draft["model"] == "fake-aux"
    assert "change_summary_failed" not in codes(job.result)
    assert stages[-1] == "comparing" and set(stages) <= set(INGESTION_STAGES)
    assert INGESTION_STAGES[-3:] == ("storing", "comparing", "done")
    view = job_view(job).model_dump(mode="json", by_alias=True)
    assert view["result"]["versionDiff"] == diff
    assert view["result"]["changeSummaryDraft"] == draft


@pytest.mark.parametrize("extra", [{}, {"previousDocumentId": None}], ids=["absent", "null"])
async def test_no_previous_keeps_m1_shape(db, extra: dict) -> None:
    h = Harness(db)
    job = await h.run(payload(**extra), summarizer=fake_client())
    assert job.status == "succeeded", job.error
    assert not {"versionDiff", "changeSummaryDraft"} & job.result.keys()
    result = job_view(job).model_dump(mode="json", by_alias=True)["result"]
    assert result.pop("versionDiff") is None and result.pop("changeSummaryDraft") is None
    assert result.keys() == job.result.keys()


async def test_previous_missing(db) -> None:
    h = Harness(db)
    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client())
    assert job.status == "succeeded", job.error
    assert {"code": "previous_version_not_found", "count": 1} in job.result["warnings"]
    assert job.result["versionDiff"] is None and job.result["changeSummaryDraft"] is None


async def test_llm_failure_is_warning(db, caplog: pytest.LogCaptureFixture) -> None:
    h = await with_old_version(db)
    error = ProviderError("fake", "bad_request", retryable=False)
    client = fake_client(lambda model, prompt: FakeReply(chunks=[], fail_before=error))
    with caplog.at_level(logging.INFO, logger="ai.ingestion"):
        job = await h.run(new_version(), document_id=NEW, summarizer=client)
    assert job.status == "succeeded", job.error
    assert job.result["changeSummaryDraft"] is None
    assert {"code": "change_summary_failed", "count": 1} in job.result["warnings"]
    assert job.result["versionDiff"]["sections"]
    assert [r.message for r in caplog.records].count("change_summary_failed") == 1


async def test_unexpected_summary_error_keeps_the_new_spec(db) -> None:
    h = await with_old_version(db)

    def broken(model: str, prompt) -> FakeReply:
        raise RuntimeError("broken")

    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client(broken))
    assert job.status == "succeeded", job.error
    assert "change_summary_failed" in codes(job.result) and job.result["versionDiff"]["sections"]


async def test_blank_draft_is_warning(db) -> None:
    h = await with_old_version(db)
    client = fake_client(lambda model, prompt: FakeReply(chunks=[" "]))
    job = await h.run(new_version(), document_id=NEW, summarizer=client)
    assert job.status == "succeeded", job.error
    assert job.result["changeSummaryDraft"] is None
    assert "change_summary_failed" in codes(job.result)


async def test_same_text_makes_no_call_and_no_warning(db) -> None:
    h = await with_old_version(db)
    calls: list[str] = []

    def script(model: str, prompt) -> FakeReply:
        calls.append(model)
        return FakeReply(chunks=["x"])

    body = new_version(storageId=OLD_STORAGE)
    job = await h.run(body, document_id=NEW, summarizer=fake_client(script))
    assert job.status == "succeeded", job.error
    assert job.result["versionDiff"]["sections"] == []
    assert job.result["changeSummaryDraft"] is None
    assert calls == [] and "change_summary_failed" not in codes(job.result)


async def test_diff_failure_is_warning_without_spec_text(
    db, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    h = await with_old_version(db)

    def broken(*args, **kwargs):
        raise ValueError("broken")

    monkeypatch.setattr(jobs.ingestion, "diff_versions", broken)
    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client())
    assert job.status == "succeeded", job.error
    assert {"code": "version_diff_failed", "count": 1} in job.result["warnings"]
    assert job.result["versionDiff"] is None and job.result["changeSummaryDraft"] is None
    assert len(await h.kb.load_active_pages(NEW)) == 26
    assert "normalizePlate" not in caplog.text


async def test_cancel_while_comparing_leaves_nothing(db, monkeypatch: pytest.MonkeyPatch) -> None:
    h = await with_old_version(db)
    heartbeat = h.queue.heartbeat

    async def lost_at_comparing(claimed, stage: str) -> bool:
        return stage != "comparing" and await heartbeat(claimed, stage)

    monkeypatch.setattr(h.queue, "heartbeat", lost_at_comparing)
    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client())
    assert job.status == "running" and job.result is None
    assert await h.kb.get_document(NEW) is None
    assert await h.kb.load_active_pages(NEW) == []
    assert len(await h.kb.load_active_pages(OLD)) == 26


async def test_route_accepts_and_validates_previous_document_id(db, mongo_uri: str) -> None:
    deps = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(create_app(deps=deps)),
            base_url="http://t",
            headers={"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"},
        ) as c:
            good = await c.post("/v1/ingestions", json=new_version())
            bad = await c.post(
                "/v1/ingestions",
                json=new_version(documentId=OLD, previousDocumentId="khong-phai-id"),
            )
        assert (good.status_code, bad.status_code) == (202, 422)
        stored = await db.jobs.find_one({"documentId": NEW})
        assert stored["payload"]["previousDocumentId"] == OLD
    finally:
        await close_deps(deps)
