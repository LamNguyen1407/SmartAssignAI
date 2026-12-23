"""Nhóm test ẩn: chạy ở chế độ đánh giá, nội dung không vào `Job` hay log (D28)."""

import json
import logging
from collections.abc import Mapping

import pytest
from pipeline_fixtures import case, io_group, make_input
from test_runner_worker import SECOND_GROUP_ID, World, all_pass
from zips import make_zip

from runner.hidden import public_only, redact_hidden
from runner.models import AssessmentResultView, OutcomeResultView
from runner.sandbox import SandboxResult, SandboxRun, fake_result
from runner.worker import run_once

HIDDEN_ID = "65f0c0ffee000000000e0002"
PUBLIC_ID = "65f0c0ffee000000000e0001"
HIDDEN_NAME = "Nhóm giữ kín"
OUTPUT_MARKERS = ("HIDDEN-STDOUT-MARKER", "HIDDEN-STDERR-MARKER")
MARKERS = ("HIDDEN-EXPECTED-MARKER", "HIDDEN-INPUT-MARKER", *OUTPUT_MARKERS)


@pytest.fixture
def world(db) -> World:
    return World(db)


def add_hidden_group(body: dict) -> None:
    group = body["testGroups"][0] | {
        "groupId": HIDDEN_ID,
        "name": HIDDEN_NAME,
        "visibility": "hidden",
        "storageId": SECOND_GROUP_ID,
    }
    body["testGroups"].append(group)


def assessment_with_hidden_group(body: dict) -> None:
    add_hidden_group(body)
    body["mode"] = "assessment"


def test_public_only_drops_hidden() -> None:
    public = io_group(case("a"))
    hidden = io_group(case("b"), visibility="hidden", group_id=HIDDEN_ID)
    inp = make_input(groups=[public, hidden])
    assert public_only(inp).groups == [public]
    assert inp.groups == [public, hidden]


def group(group_id: str, visibility: str) -> dict:
    build = {"ok": True, "status": "ok", "exitCode": 0, "log": "warning: x", "logTruncated": False}
    failed = {
        "name": "ten-case",
        "verdict": "wrong_output",
        "exitCode": 3,
        "expectedExitCode": 0,
        "durationMs": 12,
        "diff": {"line": 1, "expected": "e", "actual": "a"},
        "stderr": "err",
    }
    return {
        "groupId": group_id,
        "name": "Nhóm",
        "kind": "io",
        "visibility": visibility,
        "status": "ran",
        "skippedReason": None,
        "build": build,
        "passed": 1,
        "total": 2,
        "cases": [failed, {**failed, "name": "b", "verdict": "passed", "diff": None}],
    }


def finding(group_id: str) -> dict:
    return {"code": "memory_leak", "groupId": group_id, "case": "b", "summary": "leaked 40 bytes"}


def result(view: type[AssessmentResultView]) -> AssessmentResultView:
    build = group(PUBLIC_ID, "public")["build"]
    return view.model_validate(
        {
            "mode": "assessment",
            "summary": {
                "rulesOk": True,
                "compileOk": True,
                "testsPassed": 2,
                "testsTotal": 4,
                "memoryClean": False,
            },
            "rules": {"ok": True, "violations": []},
            "compile": {**build, "sanitizer": build},
            "tests": {
                "groups": [group(PUBLIC_ID, "public"), group(HIDDEN_ID, "hidden")],
                "memory": {
                    "checked": True,
                    "detected": True,
                    "skippedReason": None,
                    "findings": [finding(PUBLIC_ID), finding(HIDDEN_ID)],
                },
            },
            "environment": {
                "image": "x",
                "runTimeLimitMs": 1000,
                "runMemoryMb": 256,
                "outputLimitBytes": 1,
                "sanitizerTimeFactor": 3,
            },
        }
    )


@pytest.mark.parametrize("view", [AssessmentResultView, OutcomeResultView])
def test_redact_keeps_only_name_and_verdict(view: type[AssessmentResultView]) -> None:
    original = result(view)
    before = original.model_dump()
    redacted = redact_hidden(original)
    assert type(redacted) is view and original.model_dump() == before

    expected = original.model_dump(by_alias=True)
    hidden = expected["tests"]["groups"][1]
    hidden["build"]["log"] = ""
    for item in hidden["cases"]:
        item |= dict.fromkeys(("exitCode", "expectedExitCode", "durationMs", "diff", "stderr"))
    expected["tests"]["memory"]["findings"][1]["summary"] = ""
    assert redacted.model_dump(by_alias=True) == expected


@pytest.mark.mongo
@pytest.mark.anyio
async def test_self_check_never_runs_a_hidden_group(world: World) -> None:
    """`ai-api` đã chặn payload này; `runner` vẫn không tải zip của nhóm ẩn."""
    job_id = await world.enqueue(add_hidden_group)
    assert SECOND_GROUP_ID not in world.files
    await run_once(world.deps)
    job = await world.job(job_id)
    assert job.status == "succeeded" and job.result is not None
    assert [item["groupId"] for item in job.result["tests"]["groups"]] == [PUBLIC_ID]
    assert job.result["summary"]["testsTotal"] == 2


@pytest.mark.mongo
@pytest.mark.anyio
async def test_hidden_content_never_stored(
    world: World, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.files[SECOND_GROUP_ID] = make_zip(
        {
            "cases/a/expected": b"HIDDEN-EXPECTED-MARKER\n",
            "cases/a/input.txt": b"HIDDEN-INPUT-MARKER\n",
            "cases/a/args": b"input.txt",
        }
    )

    def handler(run: SandboxRun, files: Mapping[str, bytes]) -> SandboxResult:
        if run.argv[0] == "g++" or run.inputs is None or "input.txt" not in run.inputs.files:
            return all_pass(run, files)
        stdout, stderr = (f"{marker}\n".encode() for marker in OUTPUT_MARKERS)
        return fake_result(stdout=stdout, stderr=stderr)

    writes: list[str] = []
    for name in ("complete", "hand_off"):
        original = getattr(world.queue, name)

        def recording(claimed, *args, _original=original, **kwargs):
            writes.append(json.dumps([args, kwargs], ensure_ascii=False))
            return _original(claimed, *args, **kwargs)

        monkeypatch.setattr(world.queue, name, recording)

    world.use(handler)
    job_id = await world.enqueue(assessment_with_hidden_group)
    with caplog.at_level(logging.DEBUG):
        await run_once(world.deps)
    [stored] = await world.db.jobs.find({}).to_list()
    hidden = stored["result"]["tests"]["groups"][1]
    assert hidden["cases"][0]["name"] == "a" and hidden["cases"][0]["verdict"] == "wrong_output"
    assert hidden["passed"] == 0 and hidden["total"] == 1
    assert stored["result"]["tests"]["groups"][0]["passed"] == 2
    records = [json.dumps(vars(record), default=str) for record in caplog.records]
    assert len(writes) == 1 and any(job_id in record for record in records)
    text = "\n".join([json.dumps(stored, default=str), *writes, *records])
    assert [marker for marker in MARKERS if marker in text] == []


@pytest.mark.mongo
@pytest.mark.anyio
async def test_invalid_hidden_group_error_has_no_case_name(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.files[SECOND_GROUP_ID] = make_zip({"cases/ten-case-bi-mat/input.txt": b"1"})
    job_id = await world.enqueue(assessment_with_hidden_group)
    with caplog.at_level(logging.DEBUG):
        await run_once(world.deps)
    job = await world.job(job_id)
    assert job.status == "failed" and job.error is not None
    assert job.error.code == "invalid_test_group"
    assert job.error.message == f"{HIDDEN_NAME}: file test không hợp lệ"
    assert "ten-case-bi-mat" not in caplog.text
