import json
import logging
from dataclasses import replace
from pathlib import Path

import httpx
import pytest
from answer_fixtures import sample_doc, sample_pages
from conftest import RecordingTracer, SearchFixture, make_settings
from sse_helpers import key_paths, parse_sse

from app.api import create_app
from app.deps import Deps, build_deps, close_deps
from app.logging import JsonFormatter
from pipelines.answer.graph import AnswerDeps, build_answer_graph
from pipelines.answer.schemas import AnswerEventFrame

pytestmark = [pytest.mark.mongo, pytest.mark.anyio]

TOKEN = "t" * 40
EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
F4 = json.loads((EXAMPLES / "answer-request.json").read_text("utf-8"))
F5 = parse_sse((EXAMPLES / "answer-stream.sse").read_text("utf-8"))
F9 = parse_sse((EXAMPLES / "answer-stream-retrieval.sse").read_text("utf-8"))
FAQ_KEYS = {"checks.faqUnits", "checks.faqUnitsOmitted"}
HEADERS = {"Authorization": f"Bearer {TOKEN}", "X-Request-Id": F4["requestId"]}


class _Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.setFormatter(JsonFormatter())
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(self.format(record))


@pytest.fixture
async def rig(db, mongo_uri: str, recording_tracer: RecordingTracer):
    settings = make_settings(mongodb_uri=mongo_uri, mongodb_db=db.name, fake_llm_chunk_delay_ms=1)
    built = await build_deps(settings)
    pages = sample_pages()
    await built.kb.insert_pages(pages)
    assert await built.kb.activate(sample_doc(pages), expected_run_id=None)
    yield with_tracer(built, recording_tracer)
    await close_deps(built)


def with_tracer(built: Deps, tracer: RecordingTracer) -> Deps:
    answer_deps = AnswerDeps(
        kb=built.kb,
        llm=built.llm,
        tracer=tracer,
        settings=built.settings,
        embedder=built.embedder,
        chunk_search=built.chunk_search,
    )
    return replace(built, tracer=tracer, answer_graph=build_answer_graph(answer_deps))


def client_for(deps: Deps, headers: dict[str, str] | None = None) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(create_app(deps=deps)),
        base_url="http://t",
        headers=HEADERS if headers is None else headers,
    )


def frames_of(response: httpx.Response) -> list[tuple[str, dict]]:
    return parse_sse(response.text)


async def test_streams_events_in_order_with_valid_frames(
    rig: Deps, recording_tracer: RecordingTracer
) -> None:
    async with client_for(rig) as c:
        response = await c.post("/v1/answers/stream", json=F4)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["x-request-id"] == F4["requestId"]
    frames = frames_of(response)
    names = [name for name, _ in frames]
    assert names[:2] == ["step", "step"] and names[-1] == "final"
    assert names[names.index("final") - 1] == "step" and "delta" in names
    for name, data in frames:
        AnswerEventFrame.model_validate({"event": name, "data": data})
    assert [d["name"] for n, d in frames if n == "step"] == [
        "load_scope",
        "generate",
        "verify_citations",
    ]
    final = frames[-1][1]
    assert "".join(d["text"] for n, d in frames if n == "delta") == final["answer"]
    assert final["usage"]["model"] == "fake-answer" and final["status"] == "answered"
    assert final["suggestedTitle"] is None  # F4 có lịch sử
    assert recording_tracer.traces[0]["request_id"] == HEADERS["X-Request-Id"]


async def test_final_and_memory_frames_have_the_keys_of_fixture_f5(rig: Deps) -> None:
    body = {
        **F4,
        "history": [
            {
                "id": f"665f{i:020x}",
                "role": "user" if i % 2 else "assistant",
                "content": "x" * 800,
            }
            for i in range(1, 11)
        ],
    }
    async with client_for(rig) as c:
        frames = frames_of(await c.post("/v1/answers/stream", json=body))
    by_name = {name: data for name, data in frames}
    later_keys = {"retrieval", "checks.codeBlocksReviewed"} | FAQ_KEYS
    assert key_paths(by_name["final"]) == key_paths(dict(F5)["final"]) | later_keys
    assert key_paths(by_name["memory"]) == key_paths(dict(F5)["memory"])
    names = [name for name, _ in frames]
    assert names[-2:] == ["final", "memory"] and "step" not in names[names.index("final") :]


async def test_retrieval_mode_streams_the_frames_of_fixture_f9(
    search_db: SearchFixture, mongo_uri: str, recording_tracer: RecordingTracer
) -> None:
    settings = make_settings(
        mongodb_uri=mongo_uri, mongodb_db=search_db.db.name, fake_llm_chunk_delay_ms=1
    )
    built = await build_deps(settings)
    try:
        async with client_for(with_tracer(built, recording_tracer)) as c:
            response = await c.post("/v1/answers/stream", json={**F4, "modeOverride": "retrieval"})
    finally:
        await close_deps(built)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    frames = frames_of(response)
    for name, data in frames:
        AnswerEventFrame.model_validate({"event": name, "data": data})
    steps = [d["name"] for n, d in frames if n == "step"]
    assert steps == [d["name"] for n, d in F9 if n == "step"]
    final = dict(frames)["final"]
    assert key_paths(final) == key_paths(dict(F9)["final"]) | FAQ_KEYS
    assert final["mode"] == "retrieval" and final["usage"]["llmCalls"] == 2


async def test_request_id_must_match_header(rig: Deps) -> None:
    async with client_for(rig) as c:
        response = await c.post("/v1/answers/stream", json={**F4, "requestId": "req-other-9999"})
    assert response.status_code == 422 and response.json()["code"] == "invalid_request"


async def test_invalid_question_is_rejected_without_echoing_it(rig: Deps) -> None:
    capture = _Capture()
    logging.getLogger().addHandler(capture)
    logging.getLogger().setLevel(logging.INFO)
    try:
        async with client_for(rig) as c:
            question = "Q-MARK-7781" + "x" * 2000
            response = await c.post("/v1/answers/stream", json={**F4, "question": question})
    finally:
        logging.getLogger().removeHandler(capture)
    assert response.status_code == 422 and response.json()["code"] == "invalid_request"
    assert "Q-MARK-7781" not in response.text
    assert all("Q-MARK-7781" not in line for line in capture.lines)


async def test_missing_token_is_unauthorized(rig: Deps) -> None:
    async with client_for(rig, {"X-Request-Id": F4["requestId"]}) as c:
        response = await c.post("/v1/answers/stream", json=F4)
    assert response.status_code == 401 and response.json()["code"] == "unauthorized"


async def test_spec_of_another_assignment_ends_with_error_event(rig: Deps) -> None:
    async with client_for(rig) as c:
        frames = frames_of(
            await c.post(
                "/v1/answers/stream", json={**F4, "assignmentId": "665f00000000000000000299"}
            )
        )
    assert frames[-1][0] == "error" and frames[-1][1]["code"] == "spec_not_found"
    assert frames[-1][1]["retryable"] is False
