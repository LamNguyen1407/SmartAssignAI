import json
from pathlib import Path

import httpx
import pytest
from conftest import make_settings
from sse_helpers import key_paths, parse_sse

from app.api import create_app
from app.contracts import CONTRACT_MODELS, render_schemas
from app.deps import build_deps, close_deps
from jobs.ingestion import IngestionDeps, run_ingestion
from pipelines.readers import read_document

CONTRACTS = Path(__file__).parents[2] / "contracts" / "v1"
SAMPLE = Path(__file__).parents[2] / "evaluation" / "fixtures" / "sample-spec"

EXAMPLE_MODELS = {
    "ingestion-request.json": "ingestion-request",
    "job-succeeded.json": "job",
    "job-failed.json": "job",
    "answer-request.json": "answer-request",
    "assessment-request.json": "assessment-request",
    "job-assessment-succeeded.json": "job",
    "job-assessment-failed.json": "job",
    "job-stats.json": "job-stats",
}
# Khoá chỉ thêm sau M1 mà fixture của M1 chưa có (C4); giá trị phải là null.
ADDED_SINCE_M1 = {"job-succeeded.json": {"submissionId"}, "job-failed.json": {"submissionId"}}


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
    added = ADDED_SINCE_M1.get(filename, set())
    assert dumped.keys() == json.loads(raw).keys() | added
    assert all(dumped[key] is None for key in added)


@pytest.mark.mongo
@pytest.mark.anyio
async def test_real_job_response_has_the_keys_of_fixture_f2(db, mongo_uri: str) -> None:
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
        f2 = json.loads((CONTRACTS / "examples" / "job-succeeded.json").read_text("utf-8"))
        assert key_paths(real) == key_paths({**f2, "submissionId": None})
    finally:
        await close_deps(deps)


def test_answer_events_schema_has_the_five_events_of_k6() -> None:
    schema = json.loads((CONTRACTS / "answer-events.schema.json").read_text("utf-8"))
    assert len(schema["oneOf"]) == 5
    names = set()
    for branch in schema["oneOf"]:
        definition = schema["$defs"][branch["$ref"].rsplit("/", 1)[1]]
        names.add(definition["properties"]["event"]["const"])
    assert names == {"step", "delta", "final", "memory", "error"}


def test_f5_stream_frames_validate_and_no_step_follows_final() -> None:
    from pipelines.answer.schemas import AnswerEventFrame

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
