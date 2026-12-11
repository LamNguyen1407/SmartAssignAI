import json
from pathlib import Path

import httpx
import pytest
from conftest import make_settings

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
    parsed = model.model_validate_json(raw)
    assert json.loads(parsed.model_dump_json(by_alias=True)).keys() == json.loads(raw).keys()


def key_paths(obj: object, prefix: str = "") -> set[str]:
    if isinstance(obj, dict):
        paths: set[str] = set()
        for key, value in obj.items():
            here = f"{prefix}.{key}" if prefix else key
            paths.add(here)
            paths |= key_paths(value, here)
        return paths
    if isinstance(obj, list):
        return key_paths(obj[0], f"{prefix}[]") if obj else set()
    return set()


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
        assert key_paths(real) == key_paths(f2)
    finally:
        await close_deps(deps)
