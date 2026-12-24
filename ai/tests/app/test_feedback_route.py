import json
import logging
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from conftest import make_settings

from app.api import create_app
from app.logging import JsonFormatter
from app.tracing import LangfuseTracer, NoopTracer, Tracer

pytestmark = pytest.mark.anyio

HEADERS = {"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": "req-12345678"}
EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
F17 = json.loads((EXAMPLES / "feedback-request.json").read_text("utf-8"))


class FakeLangfuse:
    """Bản giả ở biên SDK: chỉ ghi lại tham số của `create_score`."""

    def __init__(self) -> None:
        self.scores: list[dict[str, object]] = []

    def create_score(self, **kwargs: object) -> None:
        self.scores.append(kwargs)


async def post(tracer: Tracer, body: dict, headers: dict | None = None) -> httpx.Response:
    # route chỉ dùng settings và tracer: không cần MongoDB
    deps = SimpleNamespace(settings=make_settings(), tracer=tracer)
    app = create_app(deps=deps)  # type: ignore[arg-type]
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://t", headers=headers or HEADERS
    ) as c:
        return await c.post("/v1/feedback", json=body)


@pytest.fixture
def langfuse() -> FakeLangfuse:
    return FakeLangfuse()


@pytest.fixture
def tracer(langfuse: FakeLangfuse) -> LangfuseTracer:
    return LangfuseTracer(make_settings(), client=langfuse)  # type: ignore[arg-type]


@pytest.mark.parametrize(("rating", "value"), [("wrong", 0.0), ("correct", 1.0)])
async def test_feedback_scores_trace(
    tracer: LangfuseTracer,
    langfuse: FakeLangfuse,
    caplog: pytest.LogCaptureFixture,
    rating: str,
    value: float,
) -> None:
    with caplog.at_level(logging.INFO):
        r = await post(tracer, {**F17, "rating": rating})
    assert r.status_code == 202 and r.json() == {"scored": True}
    # cùng `score_id` nên đánh giá lại là ghi đè; không có khoá `comment`
    assert langfuse.scores == [
        {
            "name": "user-feedback",
            "value": value,
            "trace_id": "0af7651916cd43dd8448eb211c80319c",
            "score_id": "0af7651916cd43dd8448eb211c80319c-user-feedback",
            "data_type": "BOOLEAN",
        }
    ]
    (record,) = [r for r in caplog.records if r.getMessage() == "feedback_scored"]
    assert record.fields == {"scored": True}  # type: ignore[attr-defined]


async def test_feedback_has_no_free_text(
    tracer: LangfuseTracer, langfuse: FakeLangfuse, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.DEBUG):
        r = await post(tracer, {**F17, "comment": "Trích sai mục"})
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
    assert "Trích sai mục" not in r.text and langfuse.scores == []
    assert all("Trích sai mục" not in JsonFormatter().format(rec) for rec in caplog.records)


async def test_feedback_tracing_disabled() -> None:
    r = await post(NoopTracer(), F17)
    assert r.status_code == 202 and r.json() == {"scored": False}


@pytest.mark.parametrize("patch", [{"rating": "maybe"}, {"traceId": "abc"}, {"traceId": "A" * 32}])
async def test_feedback_validation(
    tracer: LangfuseTracer, langfuse: FakeLangfuse, patch: dict
) -> None:
    r = await post(tracer, {**F17, **patch})
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
    assert langfuse.scores == []


async def test_feedback_requires_the_service_token(
    tracer: LangfuseTracer, langfuse: FakeLangfuse
) -> None:
    r = await post(tracer, F17, headers={"X-Request-Id": "req-12345678"})
    assert r.status_code == 401 and langfuse.scores == []
