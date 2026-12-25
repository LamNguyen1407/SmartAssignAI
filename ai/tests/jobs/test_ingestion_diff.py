import logging
import threading
from dataclasses import replace

import httpx
import pytest
from conftest import make_settings
from test_ingestion import DOC, STORAGE, Harness, payload
from version_fixtures import sample_v10, sample_v11

import jobs.ingestion
from app.api import create_app
from app.deps import build_deps, close_deps
from app.logging import JsonFormatter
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
SECRET = "NOI-DUNG-DE-BAI"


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


@pytest.mark.parametrize("field", ["assignmentId", "kind"])
async def test_previous_document_of_another_source_is_not_compared(db, field: str) -> None:
    h = await with_old_version(db)
    other = {"assignmentId": "665f00000000000000000299", "kind": "faq"}[field]
    await db.kbdocuments.update_one({}, {"$set": {field: other}})
    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client())
    assert job.status == "succeeded", job.error
    assert "previous_version_not_found" in codes(job.result)
    assert job.result["versionDiff"] is None


async def test_diff_settings_reach_the_job(db) -> None:
    text = "".join(f"## {i}. Mục {i}\n\n" + "dài " * 40 + "\n\n" for i in range(1, 4))
    h = Harness(
        db,
        diff_max_sections=2,
        diff_max_section_chars=60,
        diff_title_cutoff=1.0,
        change_summary_max_chars=20,
    )
    new = text.replace("dài", "ngắn").replace("## 1. Mục 1", "## 9. Mục 01")
    h.files.files = {OLD_STORAGE: text.encode(), STORAGE: new.encode()}
    await h.run(payload(version=4, storageId=OLD_STORAGE))
    prompts: list[str] = []

    def script(model: str, prompt) -> FakeReply:
        prompts.append(prompt.system)
        return FakeReply(chunks=["Một bản nháp dài hơn hai mươi ký tự."])

    body = new_version(version=5)
    job = await h.run(body, document_id=NEW, summarizer=fake_client(script))
    diff = job.result["versionDiff"]
    assert [s["status"] for s in diff["sections"]] == ["removed", "added"] and diff["truncated"]
    assert all(sum(len(o["old"] + o["new"]) for o in s["ops"]) <= 60 for s in diff["sections"])
    assert 0 < len(job.result["changeSummaryDraft"]["text"]) <= 20
    assert '<khac_biet tu="4" den="5">' in prompts[0]


async def test_summary_deadline_setting_is_used(db) -> None:
    h = await with_old_version(db)
    h.settings = replace(h.settings, summary_deadline_s=0.05)
    client = fake_client(lambda model, prompt: FakeReply(chunks=["x"], delay_s=2))
    job = await h.run(new_version(), document_id=NEW, summarizer=client)
    assert "change_summary_failed" in codes(job.result)


async def test_formats_reach_the_diff(db) -> None:
    def spec(ordinal: str) -> bytes:
        return f"# Đề\n\n## 1. A\n\n- {ordinal} điểm\n".encode()

    h = Harness(db)
    h.files.files = {OLD_STORAGE: spec("+ 5"), STORAGE: spec("5")}
    await h.run(payload(version=1, storageId=OLD_STORAGE))
    job = await h.run(new_version(), document_id=NEW)
    (section,) = job.result["versionDiff"]["sections"]
    assert "-" in section["ops"][0]["old"].split()  # cùng định dạng: giữ dấu đầu dòng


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


def assert_only_type_and_place(caplog: pytest.LogCaptureFixture, event: str) -> None:
    [record] = [r for r in caplog.records if r.getMessage() == event]
    assert record.exc_info is None and SECRET not in JsonFormatter().format(record)
    assert record.fields["jobId"] and record.fields["error"] in ("RuntimeError", "ValueError")
    assert any(frame.endswith(" broken") for frame in record.fields["frames"])


async def test_unexpected_summary_error_keeps_the_new_spec(
    db, caplog: pytest.LogCaptureFixture
) -> None:
    h = await with_old_version(db)

    def broken(model: str, prompt) -> FakeReply:
        raise RuntimeError(SECRET)

    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client(broken))
    assert job.status == "succeeded", job.error
    assert "change_summary_failed" in codes(job.result) and job.result["versionDiff"]["sections"]
    assert_only_type_and_place(caplog, "change_summary_failed")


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


async def test_diff_runs_outside_the_event_loop(db, monkeypatch: pytest.MonkeyPatch) -> None:
    h = await with_old_version(db)
    threads: list[threading.Thread] = []
    diff_versions = jobs.ingestion.diff_versions

    def recording(*args, **kwargs):
        threads.append(threading.current_thread())
        return diff_versions(*args, **kwargs)

    monkeypatch.setattr(jobs.ingestion, "diff_versions", recording)
    await h.run(new_version(), document_id=NEW)
    assert len(threads) == 1 and threads[0] is not threading.current_thread()


async def test_diff_failure_is_warning(
    db, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    h = await with_old_version(db)

    def broken(*args, **kwargs):
        raise ValueError(SECRET)

    monkeypatch.setattr(jobs.ingestion, "diff_versions", broken)
    job = await h.run(new_version(), document_id=NEW, summarizer=fake_client())
    assert job.status == "succeeded", job.error
    assert {"code": "version_diff_failed", "count": 1} in job.result["warnings"]
    assert job.result["versionDiff"] is None and job.result["changeSummaryDraft"] is None
    assert len(await h.kb.load_active_pages(NEW)) == 26
    assert_only_type_and_place(caplog, "version_diff_failed")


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
