import json
from pathlib import Path

import httpx
import pytest
from conftest import make_settings

from app.api import create_app
from app.deps import build_deps, close_deps

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

HEADERS = {"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"}
EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
FAQ = json.loads((EXAMPLES / "faq-ingestion-request.json").read_text("utf-8"))


async def test_removed_faq_leaves_no_question_or_answer_in_jobs(db, mongo_uri: str) -> None:
    deps = await build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name))
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(create_app(deps=deps)),
            base_url="http://t",
            headers=HEADERS,
        ) as c:
            assert (await c.post("/v1/ingestions", json=FAQ)).status_code == 202
            assert (await c.delete(f"/v1/documents/{FAQ['documentId']}")).status_code == 204
            assert (await c.post("/v1/ingestions", json=FAQ)).status_code == 202
        stored = json.dumps([raw async for raw in db.jobs.find({})], default=str)
        assert FAQ["documentId"] in stored
        for text in (FAQ["faq"]["question"], FAQ["faq"]["answer"]):
            assert json.dumps(text) not in stored
    finally:
        await close_deps(deps)
