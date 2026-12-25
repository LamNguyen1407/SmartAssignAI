import json
import logging
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from conftest import make_settings

from app.api import create_app
from app.logging import JsonFormatter
from app.tracing import NoopTracer
from pipelines.llm.client import LlmClient
from pipelines.llm.errors import ProviderError
from pipelines.llm.fake import FakeProvider, FakeReply
from pipelines.llm.fake_script import make_fake_script
from pipelines.llm.types import ModelRoute, Prompt, Usage
from pipelines.reports.draft_models import ImprovementDraftResponse

pytestmark = pytest.mark.anyio

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
REQUEST_ID = "req-m6-draft-0001"
HEADERS = {"Authorization": f"Bearer {'t' * 40}", "X-Request-Id": REQUEST_ID}
URL = "/v1/reports/improvement-draft"

Script = Callable[[str, Prompt], FakeReply]


def example() -> dict:
    return json.loads((EXAMPLES / "improvement-draft-request.json").read_text("utf-8"))


async def post(
    body: dict,
    *,
    script: Script | None = None,
    headers: dict[str, str] = HEADERS,
    **settings: object,
) -> tuple[httpx.Response, FakeProvider]:
    # route chỉ dùng settings, tracer và model trả lời: không cần MongoDB
    provider = FakeProvider(script or make_fake_script())
    answer = LlmClient(
        {"fake": provider},
        [ModelRoute("fake", "answer")],
        first_token_timeout_s=5,
        idle_timeout_s=5,
    )
    deps = SimpleNamespace(
        settings=make_settings(**settings),
        tracer=NoopTracer(),
        llm=SimpleNamespace(answer=answer),
    )
    app = create_app(deps=deps)  # type: ignore[arg-type]
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://t", headers=headers
    ) as c:
        return await c.post(URL, json=body), provider


async def test_returns_a_draft_for_the_contract_example() -> None:
    response, provider = await post(example())
    assert response.status_code == 200
    assert response.headers["x-request-id"] == REQUEST_ID
    expected = json.loads((EXAMPLES / "improvement-draft-response.json").read_text("utf-8"))
    assert response.json().keys() == expected.keys()
    result = ImprovementDraftResponse.model_validate(response.json())
    assert result.draft.startswith("## Gợi ý cải tiến đề") and "3.2" in result.draft
    assert result.usage.provider == "fake" and result.trace_id is None
    assert len(provider.calls) == 1


async def test_route_accepts_the_largest_m5_assignment() -> None:
    body = example()
    body["rows"][0]["criteria"] = body["rows"][0]["criteria"] * 50
    body["outcomes"][0]["description"] = "m" * 1000
    response, _ = await post(body)
    assert response.status_code == 200


async def test_route_rejects_oversized_and_empty_tables() -> None:
    oversized = example()
    oversized["rows"] = oversized["rows"] * 201
    unknown = example()
    unknown["rows"][0]["studentLabel"] = "S-MARK-7781"
    empty = {**example(), "rows": [], "unmapped": {"questionCount": 0, "escalationCount": 0}}
    other_id = {**example(), "requestId": "req-other-9999"}
    for body, code in (
        (oversized, "invalid_request"),
        (unknown, "invalid_request"),
        (empty, "empty_table"),
        (other_id, "invalid_request"),
    ):
        response, provider = await post(body)
        assert (response.status_code, response.json()["code"]) == (422, code)
        assert "S-MARK-7781" not in response.text
        assert provider.calls == []


@pytest.mark.parametrize(
    "unmapped",
    [
        {"questionCount": None, "escalationCount": 0},
        {"questionCount": 0, "escalationCount": None},
        {"questionCount": 7, "escalationCount": 0},
    ],
)
async def test_hidden_unmapped_counts_are_not_an_empty_table(unmapped: dict) -> None:
    response, _ = await post({**example(), "rows": [], "unmapped": unmapped})
    assert response.status_code == 200


def failing(**reply: object) -> Script:
    return lambda model, prompt: FakeReply(chunks=["Mục 3.2", ": thêm"], **reply)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("script", "deadline_s", "status", "code", "calls"),
    [
        (
            failing(fail_before=ProviderError("fake", "server_error", retryable=True)),
            60.0,
            503,
            "provider_unavailable",
            2,
        ),
        (failing(fail_after_chunks=1), 60.0, 503, "provider_unavailable", 1),
        (failing(delay_s=5), 0.05, 504, "deadline_exceeded", 1),
    ],
    ids=["LlmUnavailable", "StreamInterrupted", "DeadlineExceeded"],
)
async def test_route_maps_provider_errors(
    script: Script,
    deadline_s: float,
    status: int,
    code: str,
    calls: int,
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.INFO):
        response, _ = await post(example(), script=script, improvement_draft_deadline_s=deadline_s)
    assert (response.status_code, response.json()["code"]) == (status, code)
    (record,) = [r for r in caplog.records if r.getMessage() == "improvement_draft"]
    assert (record.fields["outcome"], record.fields["llmCalls"]) == (code, calls)


async def test_token_and_request_id_are_required() -> None:
    response, _ = await post(example(), headers={"X-Request-Id": REQUEST_ID})
    assert (response.status_code, response.json()["code"]) == (401, "unauthorized")
    response, _ = await post(example(), headers={"Authorization": HEADERS["Authorization"]})
    assert (response.status_code, response.json()["code"]) == (400, "missing_request_id")


async def test_route_logs_counts_only(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.DEBUG):
        response, _ = await post(example())
    lines = [JsonFormatter().format(record) for record in caplog.records]
    (line,) = [line for line in lines if json.loads(line)["event"] == "improvement_draft"]
    fields = json.loads(line)
    assert fields.pop("durationMs") >= 0
    assert {k: v for k, v in fields.items() if k not in ("ts", "level", "event")} == {
        "requestId": REQUEST_ID,
        "assignmentId": example()["assignmentId"],
        "rows": 1,
        "llmCalls": 1,
        "outcome": "ok",
        "codeBlocksReplaced": 0,
        "truncated": False,
    }
    draft_line = response.json()["draft"].splitlines()[-1]
    for line in lines:
        assert "Nhiệm vụ 2" not in line and draft_line not in line
        assert "Trạm sạc" not in line and "Gợi ý cải tiến đề" not in line


CODE = "```cpp\n" + "\n".join(f"int a{i} = {i};" for i in range(15)) + "\n```\n"


@pytest.mark.parametrize(
    ("text", "status", "outcome"),
    [
        (f"- Mục 3.2: thêm ví dụ.\n\n{CODE}", 200, "ok"),
        (CODE, 503, "provider_unavailable"),
    ],
    ids=["một phần bị ẩn", "chỉ còn chữ thay thế"],
)
async def test_route_logs_hidden_code_and_truncation(
    text: str, status: int, outcome: str, caplog: pytest.LogCaptureFixture
) -> None:
    usage = Usage(llm_calls=1, model="fake-answer", provider="fake", truncated=True)
    with caplog.at_level(logging.INFO):
        response, _ = await post(
            example(), script=lambda model, prompt: FakeReply(chunks=[text], usage=usage)
        )
    assert response.status_code == status
    (record,) = [r for r in caplog.records if r.getMessage() == "improvement_draft"]
    fields = record.fields
    assert (fields["outcome"], fields["codeBlocksReplaced"]) == (outcome, 1)
    assert fields["truncated"] is True
