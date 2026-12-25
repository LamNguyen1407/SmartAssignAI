import json
from pathlib import Path

import httpx
import pytest
from conftest import make_settings
from pydantic import ValidationError
from sse_helpers import key_paths, parse_sse

from app.api import create_app
from app.contracts import CONTRACT_MODELS, render_schemas
from app.deps import build_deps, close_deps
from jobs.ingestion import IngestionDeps, run_ingestion
from pipelines.answer.schemas import AnswerChecks, AnswerEventFrame, FinalEvent, StepEvent
from pipelines.readers import read_document

CONTRACTS = Path(__file__).parents[2] / "contracts" / "v1"
SAMPLE = Path(__file__).parents[2] / "evaluation" / "fixtures" / "sample-spec"

EXAMPLE_MODELS = {
    "ingestion-request.json": "ingestion-request",
    "job-succeeded.json": "job",
    "job-failed.json": "job",
    "answer-request.json": "answer-request",
    "faq-ingestion-request.json": "faq-ingestion-request",
    "job-succeeded-faq.json": "job",
    "feedback-request.json": "feedback-request",
    "ingestion-request-with-previous.json": "ingestion-request",
    "job-succeeded-with-diff.json": "job",
    "assessment-request.json": "assessment-request",
    "job-assessment-succeeded.json": "job",
    "job-assessment-failed.json": "job",
    "job-stats.json": "job-stats",
    "assessment-request-assessment-mode.json": "assessment-request",
    "job-assessment-mode-succeeded.json": "job",
    "job-ingestion-outcomes.json": "job",
    "improvement-draft-request.json": "improvement-draft-request",
    "improvement-draft-response.json": "improvement-draft-response",
}
# Khoá thêm sau khi fixture đã chốt byte, kèm mặc định phải có: K17 của M3, C4 của M4, H1 của M5.
ADDED_SINCE_M1 = {
    "ingestion-request.json": {"previousDocumentId": None},
    "job-succeeded-faq.json": {"submissionId": None},
    "job-succeeded-with-diff.json": {"submissionId": None},
    "job-succeeded.json": {"submissionId": None},
    "job-failed.json": {"submissionId": None},
    "job-ingestion-outcomes.json": {"submissionId": None},
    "assessment-request.json": {
        "llmReviewAllowed": False,
        "criteria": [],
        "outcomes": [],
        "outcomeThreshold": 0.6,
        "policy": {"protectedIdentifiers": [], "maxCodeLines": 10},
        "redactedLines": {},
    },
}


def test_committed_schemas_match_models() -> None:
    rendered = render_schemas()
    assert set(rendered) == {f"{name}.schema.json" for name in CONTRACT_MODELS}
    for filename, text in rendered.items():
        assert (CONTRACTS / filename).read_text("utf-8") == text, filename


@pytest.mark.parametrize("filename", sorted(EXAMPLE_MODELS))
def test_examples_validate(filename: str) -> None:
    raw = (CONTRACTS / "examples" / filename).read_text("utf-8")
    assert raw.endswith("}\n") and not raw.endswith("\n\n")
    model = CONTRACT_MODELS[EXAMPLE_MODELS[filename]]
    dumped = json.loads(model.model_validate_json(raw).model_dump_json(by_alias=True))
    added = ADDED_SINCE_M1.get(filename, {})
    assert dumped.keys() == json.loads(raw).keys() | added.keys()
    assert {key: dumped[key] for key in added} == added


@pytest.mark.mongo
@pytest.mark.anyio
async def test_real_job_response_has_the_keys_of_fixture_f_m5_4(db, mongo_uri: str) -> None:
    deps = await build_deps(
        make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name, full_context_token_budget=10)
    )
    try:
        body = json.loads((CONTRACTS / "examples" / "ingestion-request.json").read_text("utf-8"))
        body["format"] = "md"
        body["filename"] = "spec.md"

        class OneFile:
            async def read(self, storage_id: str, *, max_bytes: int) -> bytes:
                return (SAMPLE / "spec.md").read_bytes()

        app = create_app(deps=deps)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app),
            base_url="http://t",
            headers={"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"},
        ) as c:
            job_id = (await c.post("/v1/ingestions", json=body)).json()["jobId"]
            claimed = await deps.queue.claim(types=("ingestion",))
            assert claimed is not None
            await run_ingestion(
                claimed,
                IngestionDeps(
                    kb=deps.kb,
                    queue=deps.queue,
                    files=OneFile(),
                    embedder=deps.embedder,
                    settings=deps.settings,
                    read=read_document,
                ),
            )
            real = (await c.get(f"/v1/jobs/{job_id}")).json()
        assert real["status"] == "succeeded", real
        example = json.loads(
            (CONTRACTS / "examples" / "job-ingestion-outcomes.json").read_text("utf-8")
        )
        assert key_paths(real) == key_paths({**example, "submissionId": None}) | {
            "result.versionDiff",
            "result.changeSummaryDraft",
        }
    finally:
        await close_deps(deps)


def test_diff_section_flag_is_optional() -> None:
    raw = json.loads((CONTRACTS / "examples" / "job-succeeded-with-diff.json").read_text("utf-8"))
    sections = raw["result"]["versionDiff"]["sections"]
    assert sections and all("truncated" not in s for s in sections)  # job trước khi có cờ

    def flags() -> list[bool | None]:
        job = CONTRACT_MODELS["job"].model_validate(raw).model_dump(mode="json", by_alias=True)
        return [s["truncated"] for s in job["result"]["versionDiff"]["sections"]]

    assert flags() == [None] * len(sections)
    sections[0]["truncated"] = True
    assert flags() == [True, *[None] * (len(sections) - 1)]


def test_reembed_contract_of_c19() -> None:
    request, response = (
        json.loads((CONTRACTS / f"reembed-{name}.schema.json").read_text("utf-8"))
        for name in ("request", "response")
    )
    assert request["required"] == ["dryRun"] and request["additionalProperties"] is False
    limit = request["properties"]["limit"]
    assert (limit["minimum"], limit["maximum"]) == (1, 200)
    assert set(response["required"]) == {"chunks", "stale", "updated", "remaining"}


def test_answer_events_schema_has_the_five_events_of_k6() -> None:
    schema = json.loads((CONTRACTS / "answer-events.schema.json").read_text("utf-8"))
    assert len(schema["oneOf"]) == 5
    names = set()
    for branch in schema["oneOf"]:
        definition = schema["$defs"][branch["$ref"].rsplit("/", 1)[1]]
        names.add(definition["properties"]["event"]["const"])
    assert names == {"step", "delta", "final", "memory", "error"}


def test_f5_stream_frames_validate_and_no_step_follows_final() -> None:
    raw = (CONTRACTS / "examples" / "answer-stream.sse").read_text("utf-8")
    assert raw.endswith("\n\n")
    frames = parse_sse(raw)
    assert [name for name, _ in frames] == [
        "step", "step", "delta", "delta", "step", "final", "memory"
    ]  # fmt: skip
    for name, data in frames:
        AnswerEventFrame.model_validate({"event": name, "data": data})
    final_at = [name for name, _ in frames].index("final")
    assert "step" not in [name for name, _ in frames[final_at:]]


def test_f9_retrieval_stream_frames_validate() -> None:
    raw = (CONTRACTS / "examples" / "answer-stream-retrieval.sse").read_text("utf-8")
    assert raw.endswith("\n\n")
    frames = parse_sse(raw)
    for name, data in frames:
        AnswerEventFrame.model_validate({"event": name, "data": data})
    assert [data["name"] for name, data in frames if name == "step"] == [
        "load_scope",
        "rewrite_query",
        "retrieve",
        "generate",
        "verify_citations",
    ]
    final = FinalEvent.model_validate(dict(frames)["final"])
    assert final.mode == "retrieval" and final.retrieval is not None
    assert final.retrieval.unit_refs == ["s8", "s5", "s15", "s26"]
    dumped = final.model_dump(mode="json", by_alias=True, exclude_unset=True)
    assert key_paths(dumped) == key_paths(dict(frames)["final"])


def test_f18_faq_stream_frames_validate() -> None:
    raw = (CONTRACTS / "examples" / "answer-stream-faq.sse").read_text("utf-8")
    assert raw.endswith("\n\n")
    frames = parse_sse(raw)
    assert [name for name, _ in frames] == ["step", "step", "delta", "step", "final"]
    for name, data in frames:
        AnswerEventFrame.model_validate({"event": name, "data": data})
    raw_final = dict(frames)["final"]
    final = FinalEvent.model_validate(raw_final)
    assert [(c.kind, c.ref, c.section) for c in final.citations] == [("faq", "f1", "FAQ 1")]
    assert final.checks.faq_units == 1 and final.checks.faq_units_omitted == 0
    assert final.model_dump(mode="json", by_alias=True) == raw_final


def test_final_without_retrieval_keeps_the_m1_shape() -> None:
    f5 = dict(parse_sse((CONTRACTS / "examples" / "answer-stream.sse").read_text("utf-8")))["final"]
    dumped = FinalEvent.model_validate(f5).model_dump(mode="json", by_alias=True)
    assert "retrieval" in dumped and dumped["retrieval"] is None
    assert dumped["checks"]["codeBlocksReviewed"] == 0
    assert dumped["checks"]["faqUnits"] == 0
    checks = AnswerChecks(citations_dropped=1, code_blocks_replaced=2)
    assert checks.code_blocks_reviewed == 0


def test_step_names_are_a_closed_set() -> None:
    assert StepEvent(name="review_code").name == "review_code"
    with pytest.raises(ValidationError):
        StepEvent(name="rerank")  # type: ignore[arg-type]


def test_assessment_request_covers_each_evidence_and_a_hidden_group() -> None:
    raw = json.loads(
        (CONTRACTS / "examples" / "assessment-request-assessment-mode.json").read_text("utf-8")
    )
    assert sorted(c["evidence"] for c in raw["criteria"]) == ["review", "static", "tests"]
    assert [g["visibility"] for g in raw["testGroups"]].count("hidden") == 1


def test_assessment_result_uses_the_request_groups() -> None:
    examples = CONTRACTS / "examples"
    request = json.loads((examples / "assessment-request-assessment-mode.json").read_text("utf-8"))
    job = json.loads((examples / "job-assessment-mode-succeeded.json").read_text("utf-8"))
    sent = {g["groupId"]: g["visibility"] for g in request["testGroups"]}
    ran = job["result"]["tests"]["groups"]
    refs = [
        ref
        for criterion in job["result"]["criteria"]
        for ref in criterion["evidenceRefs"]
        if ref["kind"] == "test_group"
    ]
    assert {g["groupId"]: g["visibility"] for g in ran} == sent
    assert {r["groupId"]: r["visibility"] for r in refs} == sent


def draft_request() -> dict:
    return json.loads(
        (CONTRACTS / "examples" / "improvement-draft-request.json").read_text("utf-8")
    )


def test_draft_request_limits_match_m5() -> None:
    model = CONTRACT_MODELS["improvement-draft-request"]

    def body(*, description: int, criteria: int) -> dict:
        raw = draft_request()
        raw["outcomes"][0]["description"] = "m" * description
        raw["rows"][0]["criteria"] = raw["rows"][0]["criteria"] * criteria
        return raw

    model.model_validate(body(description=1000, criteria=50))
    for too_big in (body(description=1001, criteria=50), body(description=1000, criteria=51)):
        with pytest.raises(ValidationError):
            model.model_validate(too_big)


def test_draft_request_needs_every_count_and_no_other_field() -> None:
    model = CONTRACT_MODELS["improvement-draft-request"]
    hidden = draft_request()
    hidden["rows"][0]["questionCount"] = None
    model.model_validate(hidden)

    missing = draft_request()
    del missing["rows"][0]["questionCount"]
    unknown = draft_request()
    unknown["rows"][0]["studentLabel"] = "x"
    out_of_range = draft_request()
    out_of_range["rows"][0]["wrongFeedbackRate"] = 1.5
    for bad in (missing, unknown, out_of_range):
        with pytest.raises(ValidationError):
            model.model_validate(bad)
