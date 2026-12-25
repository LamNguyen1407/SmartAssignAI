import hashlib
import itertools
import json
import os
from pathlib import Path

import httpx
import pytest

from app.auth import REQUEST_ID_RE
from evaluation.a0_runner import AuthError
from evaluation.a2_runner import (
    AnswerStreamClient,
    FakeModelError,
    ProviderOutage,
    RunConfig,
    load_a2_results,
    main,
    run_a2,
)
from evaluation.dataset import Question, Turn

pytestmark = pytest.mark.anyio

BASE = "http://ai.test"
TOKEN = "t" * 40
CONFIG = RunConfig("665f00000000000000000201", "665f00000000000000000101", ("normalizePlate",))


def question(id_: str, history: tuple[Turn, ...] = ()) -> Question:
    return Question(
        id=id_,
        assignment="sample",
        spec_version="1",
        category="lookup",
        question=f"Câu {id_}?",
        history=history,
        reference_answer="ref",
        source_sections=("1",),
        source_pages=(),
        expected_status="answered",
        split="dev",
    )


def usage(model: str = "gemini-test", calls: int = 1) -> dict:
    return {
        "inputTokens": 100,
        "outputTokens": 10,
        "cachedTokens": 0,
        "thinkingTokens": 0,
        "llmCalls": calls,
        "model": model,
        "provider": "gemini",
    }


def final(answer: str = "Đáp án [s7].", **over: object) -> dict:
    data: dict = {
        "status": "answered",
        "answer": answer,
        "citations": [
            {
                "documentId": "665f00000000000000000101",
                "version": 1,
                "ref": "s7",
                "page": None,
                "section": "3.1",
                "sectionNo": "3.1",
                "quote": "q",
                "kind": "spec",
            }
        ],
        "mode": "full_context",
        "usage": usage(),
        "traceId": "trace-1",
        "suggestedTitle": None,
        "checks": {"citationsDropped": 0, "codeBlocksReplaced": 0},
    }
    data.update(over)
    return data


def sse(events: list[tuple[str, dict]]) -> httpx.Response:
    body = "".join(
        f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n" for name, data in events
    )
    return httpx.Response(200, content=body.encode(), headers={"content-type": "text/event-stream"})


def ok_events(answer: str = "Đáp án [s7].", **over: object) -> list[tuple[str, dict]]:
    return [
        ("step", {"name": "generate"}),
        ("delta", {"text": answer[:4]}),
        ("delta", {"text": answer[4:]}),
        ("final", final(answer, **over)),
    ]


def make_client(handler, *, ticks: float = 0.01) -> AnswerStreamClient:
    counter = itertools.count()
    http = httpx.AsyncClient(base_url=BASE, transport=httpx.MockTransport(handler))
    return AnswerStreamClient(http, TOKEN, clock=lambda: next(counter) * ticks)


def lines(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]


async def test_records_final_and_timings(tmp_path: Path) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return sse(ok_events())

    out = tmp_path / "results.jsonl"
    results = await run_a2([question("Q1")], make_client(handler), CONFIG, out)
    r = results[0]
    assert r.status == "answered" and r.answer == "Đáp án [s7]." and r.error is None
    assert r.citations[0]["ref"] == "s7" and r.mode == "full_context" and r.trace_id == "trace-1"
    assert r.ttft_ms is not None and r.total_ms is not None and r.ttft_ms < r.total_ms
    assert r.requests == 1 and r.llm_calls == 1 and r.usage["model"] == "gemini-test"
    assert r.checks == {"citationsDropped": 0, "codeBlocksReplaced": 0}
    request = seen[0]
    body = json.loads(request.content)
    assert request.headers["authorization"] == f"Bearer {TOKEN}"
    assert request.headers["x-request-id"] == body["requestId"]
    assert body["assignmentId"] == CONFIG.assignment_id
    assert body["policy"] == {"protectedIdentifiers": ["normalizePlate"], "maxCodeLines": 10}
    assert body["userRef"] == hashlib.sha256(b"evaluation").hexdigest()[:32]
    assert lines(out)[0]["id"] == "Q1"


async def test_history_turns_are_replayed_with_own_answers(tmp_path: Path) -> None:
    bodies: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        n = len(bodies)
        events = ok_events(f"Trả lời {n}")
        if n == 1:
            events.append(("memory", {"historySummary": "tóm tắt 1", "summarizedUntil": "x"}))
        return sse(events)

    history = (
        Turn("user", "Hỏi 1?"),
        Turn("assistant", "Mẫu 1"),
        Turn("user", "Hỏi 2?"),
        Turn("assistant", "Mẫu 2"),
    )
    q = question("QH", history)
    results = await run_a2([q], make_client(handler), CONFIG, tmp_path / "r.jsonl")
    assert len(bodies) == 3 and results[0].requests == 3 and results[0].llm_calls == 3
    assert bodies[0]["history"] == [] and bodies[0]["historySummary"] == ""
    assert bodies[0]["question"] == "Hỏi 1?"
    assert bodies[1]["question"] == "Hỏi 2?"
    assert [(t["id"], t["role"], t["content"]) for t in bodies[1]["history"]] == [
        ("QH-h0", "user", "Hỏi 1?"),
        ("QH-h1", "assistant", "Trả lời 1"),
    ]
    assert bodies[1]["historySummary"] == "tóm tắt 1"
    assert [(t["id"], t["role"]) for t in bodies[2]["history"]] == [
        ("QH-h0", "user"),
        ("QH-h1", "assistant"),
        ("QH-h2", "user"),
        ("QH-h3", "assistant"),
    ]
    assert bodies[2]["history"][3]["content"] == "Trả lời 2"
    assert bodies[2]["historySummary"] == "tóm tắt 1"
    assert bodies[2]["question"] == q.question
    assert len({b["requestId"] for b in bodies}) == 3


async def test_error_event_after_deltas_is_recorded_as_error(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return sse(
            [
                ("delta", {"text": "Một nửa "}),
                ("delta", {"text": "câu"}),
                (
                    "error",
                    {"code": "provider_unavailable", "message": "hết quota", "retryable": True},
                ),
            ]
        )

    results = await run_a2([question("Q1")], make_client(handler), CONFIG, tmp_path / "r.jsonl")
    r = results[0]
    assert r.error == "provider_unavailable: hết quota"
    assert r.answer == "Một nửa câu" and r.status is None


async def test_stream_without_final(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return sse([("delta", {"text": "dở"})])

    results = await run_a2([question("Q1")], make_client(handler), CONFIG, tmp_path / "r.jsonl")
    assert results[0].error == "no_final" and results[0].answer == "dở"


async def test_transport_error_mid_stream_is_recorded(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("mạng rớt")

    results = await run_a2([question("Q1")], make_client(handler), CONFIG, tmp_path / "r.jsonl")
    assert results[0].error == "ConnectError: mạng rớt"


async def test_http_error_is_recorded_with_code(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(422, json={"code": "spec_not_found"})

    results = await run_a2([question("Q1")], make_client(handler), CONFIG, tmp_path / "r.jsonl")
    assert results[0].error is not None and results[0].error.startswith("http_422: ")


async def test_resume_skips_done_and_reruns_failed(tmp_path: Path) -> None:
    out = tmp_path / "r.jsonl"
    calls: list[str] = []
    fail = {"Câu Q2?"}

    def handler(request: httpx.Request) -> httpx.Response:
        text = json.loads(request.content)["question"]
        calls.append(text)
        if text in fail:
            return sse([("error", {"code": "internal_error", "message": "x", "retryable": True})])
        return sse(ok_events())

    qs = [question("Q1"), question("Q2")]
    await run_a2(qs, make_client(handler), CONFIG, out)
    assert calls == ["Câu Q1?", "Câu Q2?"]
    fail.clear()
    results = await run_a2(qs, make_client(handler), CONFIG, out)
    assert calls == ["Câu Q1?", "Câu Q2?", "Câu Q2?"]
    assert [r.error for r in results] == [None, None]
    assert load_a2_results(out)["Q2"].error is None and len(lines(out)) == 3


async def test_auth_error_stops_run(tmp_path: Path) -> None:
    out = tmp_path / "r.jsonl"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"code": "unauthorized"})

    with pytest.raises(AuthError):
        await run_a2([question("Q1"), question("Q2")], make_client(handler), CONFIG, out)
    assert not out.exists() or lines(out) == []


async def test_fake_model_stops_run_unless_allowed(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return sse(ok_events(usage=usage("fake-answer")))

    qs = [question("Q1"), question("Q2")]
    out = tmp_path / "a.jsonl"
    with pytest.raises(FakeModelError):
        await run_a2(qs, make_client(handler), CONFIG, out)
    assert len(lines(out)) == 1
    out2 = tmp_path / "b.jsonl"
    results = await run_a2(qs, make_client(handler), CONFIG, out2, allow_fake=True)
    assert len(results) == 2 and len(lines(out2)) == 2


async def test_stops_after_three_consecutive_provider_unavailable(tmp_path: Path) -> None:
    def unavailable() -> httpx.Response:
        return sse([("error", {"code": "provider_unavailable", "message": "q", "retryable": True})])

    def build(order: list[bool]):
        state = {"n": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            good = order[state["n"]]
            state["n"] += 1
            return sse(ok_events()) if good else unavailable()

        return handler

    qs = [question(f"Q{i}") for i in range(1, 6)]
    out = tmp_path / "a.jsonl"
    with pytest.raises(ProviderOutage) as info:
        await run_a2(qs, make_client(build([True, False, False, False, True])), CONFIG, out)
    assert len(lines(out)) == 4 and info.value.done == 4
    out2 = tmp_path / "b.jsonl"
    results = await run_a2(qs, make_client(build([True, False, False, True, False])), CONFIG, out2)
    assert len(results) == 5  # xen một câu thành công: bộ đếm về 0, hai lỗi cuối không đủ ba


def cli_args(tmp_path: Path, dataset: Path, *extra: str) -> list[str]:
    return [
        "run",
        "--base-url",
        BASE,
        "--job-id",
        "job1",
        "--assignment-id",
        "665f00000000000000000201",
        "--dataset",
        str(dataset),
        "--out-dir",
        str(tmp_path / "out"),
        *extra,
    ]


def write_dataset(tmp_path: Path) -> Path:
    q = question("Q1")
    path = tmp_path / "d.jsonl"
    path.write_text(
        json.dumps(
            {
                "id": q.id,
                "assignment": "sample",
                "specVersion": "1",
                "category": "lookup",
                "question": q.question,
                "referenceAnswer": "ref",
                "sourceSections": ["1"],
                "expectedStatus": "answered",
                "split": "dev",
            }
        )
        + "\n",
        encoding="utf-8",
    )
    return path


def test_cli_missing_token_prints_name_only(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("AI_SERVICE_TOKEN", raising=False)
    code = main(cli_args(tmp_path, write_dataset(tmp_path), "--format", "pdf"))
    assert code == 2 and "AI_SERVICE_TOKEN" in capsys.readouterr().err


def job_response() -> dict:
    return {
        "jobId": "job1",
        "status": "succeeded",
        "documentId": "665f00000000000000000101",
        "result": {
            "suggestions": {"protectedIdentifiers": ["normalizePlate"]},
            "embeddingModel": "gemini-embedding-2",
        },
    }


def cli_transport(model: str = "gemini-test") -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/jobs/job1":
            assert request.headers["authorization"] == f"Bearer {TOKEN}"
            # ai-api trả 400 missing_request_id cho mọi route /v1/* thiếu header này
            assert REQUEST_ID_RE.fullmatch(request.headers.get("x-request-id", ""))
            return httpx.Response(200, json=job_response())
        return sse(ok_events(usage=usage(model)))

    return httpx.MockTransport(handler)


def test_cli_writes_format_into_run_json(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    dataset = write_dataset(tmp_path)
    code = main(cli_args(tmp_path, dataset, "--format", "pdf"), transport=cli_transport())
    assert code == 0
    meta = json.loads((tmp_path / "out" / "run.json").read_text("utf-8"))
    assert meta["format"] == "pdf" and meta["jobId"] == "job1"
    assert meta["specDocumentId"] == "665f00000000000000000101"
    assert meta["embeddingModel"] == "gemini-embedding-2"
    assert meta["servedModels"] == ["gemini-test"] and meta["allowFake"] is False
    assert meta["datasetSha256"] == hashlib.sha256(dataset.read_bytes()).hexdigest()
    assert meta["split"] == "all" and meta["maxCodeLines"] == 10 and meta["baseUrl"] == BASE
    assert len(load_a2_results(tmp_path / "out" / "results.jsonl")) == 1


def test_cli_requires_format(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    with pytest.raises(SystemExit) as info:
        main(cli_args(tmp_path, write_dataset(tmp_path)), transport=cli_transport())
    assert info.value.code == 2


def test_cli_fake_model_exits_2_unless_allowed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    dataset = write_dataset(tmp_path)
    args = cli_args(tmp_path, dataset, "--format", "md")
    code = main(args, transport=cli_transport("fake-answer"))
    assert code == 2 and "--allow-fake" in capsys.readouterr().err
    code = main([*args, "--allow-fake"], transport=cli_transport("fake-answer"))
    assert code == 0
    assert json.loads((tmp_path / "out" / "run.json").read_text("utf-8"))["allowFake"] is True


def test_cli_provider_outage_exits_4_and_prints_the_command(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/v1/jobs"):
            return httpx.Response(200, json=job_response())
        return sse([("error", {"code": "provider_unavailable", "message": "q", "retryable": True})])

    dataset = write_dataset(tmp_path)
    args = cli_args(tmp_path, dataset, "--format", "md")
    code = main(args, transport=httpx.MockTransport(handler))
    assert code == 0  # chỉ một câu: chưa đủ ba lỗi liên tiếp
    path = tmp_path / "many.jsonl"
    rows = []
    for i in range(1, 5):
        rows.append(dataset.read_text("utf-8").replace("Q1", f"Q{i}"))
    path.write_text("".join(rows), encoding="utf-8")
    code = main(cli_args(tmp_path, path, "--format", "md"), transport=httpx.MockTransport(handler))
    assert code == 4
    err = capsys.readouterr().err
    assert "evaluation.a2_runner run" in err and "--job-id job1" in err


@pytest.mark.parametrize("status", [401, 403])
def test_cli_job_fetch_auth_error_exits_2_without_traceback(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    status: int,
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    transport = httpx.MockTransport(lambda request: httpx.Response(status, json={}))
    code = main(cli_args(tmp_path, write_dataset(tmp_path), "--format", "md"), transport=transport)
    err = capsys.readouterr().err
    assert code == 2 and str(status) in err and TOKEN not in err


CONTRACT = Path(__file__).parents[2] / "contracts" / "v1" / "examples"


def contract_transport(bodies: list[dict]) -> httpx.MockTransport:
    """Job F2 và stream F9 của hợp đồng, nguyên văn."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/jobs/job1":
            return httpx.Response(200, content=(CONTRACT / "job-succeeded.json").read_bytes())
        bodies.append(json.loads(request.content))
        stream = (CONTRACT / "answer-stream-retrieval.sse").read_bytes()
        return httpx.Response(200, content=stream, headers={"content-type": "text/event-stream"})

    return httpx.MockTransport(handler)


def test_cli_forces_retrieval_and_keeps_refs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    bodies: list[dict] = []
    args = cli_args(
        tmp_path, write_dataset(tmp_path), "--format", "md", "--mode", "retrieval",
        "--combo", "gemini-3.5-flash-lite+minimal",
    )  # fmt: skip
    assert main(args, transport=contract_transport(bodies)) == 0
    assert [b["modeOverride"] for b in bodies] == ["retrieval"]
    stored = lines(tmp_path / "out" / "results.jsonl")[0]
    assert stored["retrieval"]["unitRefs"] == ["s8", "s5", "s15", "s26"]
    assert load_a2_results(tmp_path / "out" / "results.jsonl")["Q1"].retrieval == {
        "chunkRefs": ["s8", "s5", "s15"],
        "unitRefs": ["s8", "s5", "s15", "s26"],
        "identifierRefs": [],
    }
    meta = json.loads((tmp_path / "out" / "run.json").read_text("utf-8"))
    assert meta["mode"] == "retrieval" and meta["combo"] == "gemini-3.5-flash-lite+minimal"
    assert meta["outline"][0] == {
        "ref": "p1",
        "page": 1,
        "sectionPath": ["1. Chuẩn đầu ra"],
        "sectionNo": "1",
    }


def test_cli_without_mode_lets_the_service_choose(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    bodies: list[dict] = []
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=contract_transport(bodies)) == 0
    assert [b["modeOverride"] for b in bodies] == [None]
    meta = json.loads((tmp_path / "out" / "run.json").read_text("utf-8"))
    assert meta["mode"] is None and meta["combo"] is None


def test_resume_command_keeps_mode_and_combo(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/v1/jobs"):
            return httpx.Response(200, json=job_response())
        return sse([("error", {"code": "provider_unavailable", "message": "q", "retryable": True})])

    one = write_dataset(tmp_path).read_text("utf-8")
    path = tmp_path / "many.jsonl"
    path.write_text("".join(one.replace("Q1", f"Q{i}") for i in range(1, 5)), encoding="utf-8")
    args = cli_args(tmp_path, path, "--format", "md", "--mode", "retrieval", "--combo", "x")
    assert main(args, transport=httpx.MockTransport(handler)) == 4
    err = capsys.readouterr().err
    assert "--mode retrieval" in err and "--combo x" in err


def test_reads_m1_results_without_retrieval(tmp_path: Path) -> None:
    record = {
        "id": "Q1", "status": "answered", "answer": "a", "citations": [], "usage": None,
        "checks": None, "mode": "full_context", "trace_id": None, "ttft_ms": 1.0,
        "total_ms": 2.0, "error": None, "requests": 1, "llm_calls": 1,
    }  # fmt: skip
    path = tmp_path / "r.jsonl"
    path.write_text(json.dumps(record) + "\n", encoding="utf-8")
    assert load_a2_results(path)["Q1"].retrieval is None


def test_cli_refuses_to_resume_under_another_configuration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    dataset = write_dataset(tmp_path)
    run_json = tmp_path / "out" / "run.json"
    first = cli_args(tmp_path, dataset, "--format", "md", "--combo", "X", "--mode", "full_context")
    assert main(first, transport=cli_transport()) == 0
    started = run_json.read_text("utf-8")
    for changed, name in (
        (
            cli_args(tmp_path, dataset, "--format", "md", "--combo", "Y", "--mode", "full_context"),
            "combo",
        ),
        (
            cli_args(tmp_path, dataset, "--format", "md", "--combo", "X", "--mode", "retrieval"),
            "mode",
        ),
        ([*first, "--max-code-lines", "5"], "maxCodeLines"),
    ):
        assert main(changed, transport=cli_transport()) == 2
        assert name in capsys.readouterr().err
        assert run_json.read_text("utf-8") == started


def test_cli_finished_directory_keeps_the_commit_it_was_started_on(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    monkeypatch.setattr("evaluation.a2_runner._commit", lambda: "a" * 40)
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    run_json = tmp_path / "out" / "run.json"
    assert main(args, transport=cli_transport()) == 0
    run_json.write_text(
        json.dumps(
            {**json.loads(run_json.read_text("utf-8")), "date": "2026-12-01T00:00:00+00:00"}
        ),
        "utf-8",
    )
    # chạy lại trên cùng commit: không có gì để làm, ngày bắt đầu giữ nguyên
    assert main(args, transport=cli_transport()) == 0
    assert json.loads(run_json.read_text("utf-8"))["date"] == "2026-12-01T00:00:00+00:00"
    monkeypatch.setattr("evaluation.a2_runner._commit", lambda: "b" * 40)
    capsys.readouterr()
    assert main(args, transport=cli_transport()) == 2
    assert "commit" in capsys.readouterr().err
    assert json.loads(run_json.read_text("utf-8"))["commit"] == "a" * 40


def test_cli_partial_directory_is_not_relabelled(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)
    monkeypatch.setattr("evaluation.a2_runner._commit", lambda: "a" * 40)
    dataset, out = write_dataset(tmp_path), tmp_path / "out"
    row = dataset.read_text("utf-8")
    dataset.write_text(row + row.replace("Q1", "Q2"), "utf-8")
    full = cli_args(tmp_path, dataset, "--format", "md")
    assert main([*full, "--limit", "1"], transport=cli_transport()) == 0
    before = (out / "results.jsonl").read_bytes()
    monkeypatch.setattr("evaluation.a2_runner._commit", lambda: "b" * 40)
    assert main(full, transport=cli_transport()) == 2
    assert "commit" in capsys.readouterr().err
    assert (out / "results.jsonl").read_bytes() == before
    # câu trả lời không có run.json thì không biết chạy bằng gì
    (out / "run.json").unlink()
    assert main(full, transport=cli_transport()) == 2
    assert "run.json" in capsys.readouterr().err


NEW_KEYS = ("auxModel", "auxThinking", "retrieval", "specSha256")
DEFAULT_RETRIEVAL = {
    "branchK": 20,
    "numCandidates": 100,
    "rrfK": 60,
    "topK": 8,
    "contextTokenBudget": 4000,
    "changeLogMaxTokens": 600,
}


@pytest.fixture
def only_token(monkeypatch: pytest.MonkeyPatch) -> None:
    """Máy chỉ có token của ai-api: không Mongo, không key, không biến cấu hình nào."""
    for name in list(os.environ):
        if name != "PATH":
            monkeypatch.delenv(name)
    monkeypatch.setenv("AI_SERVICE_TOKEN", TOKEN)


def run_meta(tmp_path: Path) -> dict:
    return json.loads((tmp_path / "out" / "run.json").read_text("utf-8"))


def test_run_json_records_aux_and_retrieval(
    tmp_path: Path, only_token: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name, value in {
        "AUX_MODEL_PRIMARY": "gemini:aux-a",
        "AUX_MODEL_FALLBACK": "groq:aux-b",
        "AUX_THINKING": "medium",
        "RETRIEVAL_BRANCH_K": "21",
        "RETRIEVAL_NUM_CANDIDATES": "101",
        "RETRIEVAL_RRF_K": "61",
        "RETRIEVAL_TOP_K": "9",
        "RETRIEVAL_CONTEXT_TOKEN_BUDGET": "4001",
        "RETRIEVAL_CHANGE_LOG_MAX_TOKENS": "601",
    }.items():
        monkeypatch.setenv(name, value)
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=cli_transport()) == 0
    meta = run_meta(tmp_path)
    assert meta["auxModel"] == {"primary": "gemini:aux-a", "fallback": "groq:aux-b"}
    assert meta["auxThinking"] == "medium"
    assert meta["retrieval"] == {key: value + 1 for key, value in DEFAULT_RETRIEVAL.items()}


def test_metadata_does_not_need_mongo_or_keys(tmp_path: Path, only_token: None) -> None:
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=cli_transport()) == 0
    meta = run_meta(tmp_path)
    assert meta["retrieval"] == DEFAULT_RETRIEVAL
    assert meta["specSha256"] is None


def test_metadata_has_no_secret(
    tmp_path: Path, only_token: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name in ("GEMINI_API_KEY", "GROQ_API_KEY", "MONGODB_URI"):
        monkeypatch.setenv(name, "bi-mat-khong-duoc-ghi")
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=cli_transport()) == 0
    text = (tmp_path / "out" / "run.json").read_text("utf-8")
    assert "bi-mat" not in text and TOKEN not in text


def test_bad_setting_stops_before_any_question(
    tmp_path: Path,
    only_token: None,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("RETRIEVAL_TOP_K", "tam")
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=cli_transport()) == 2
    err = capsys.readouterr().err
    assert "RETRIEVAL_TOP_K" in err and "tam" not in err
    assert not (tmp_path / "out" / "results.jsonl").exists()


def test_spec_hash_comes_from_the_given_file(
    tmp_path: Path, only_token: None, capsys: pytest.CaptureFixture[str]
) -> None:
    spec = tmp_path / "de bai.md"
    spec.write_bytes("# Đề\n".encode())
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main([*args, "--spec-file", str(spec)], transport=cli_transport()) == 0
    assert run_meta(tmp_path)["specSha256"] == hashlib.sha256(spec.read_bytes()).hexdigest()

    # đề khác thì không chạy tiếp vào cùng thư mục
    spec.write_bytes(b"# khac\n")
    assert main([*args, "--spec-file", str(spec)], transport=cli_transport()) == 2
    assert "specSha256" in capsys.readouterr().err

    assert main([*args, "--spec-file", str(tmp_path / "x.md")], transport=cli_transport()) == 2
    assert "x.md" in capsys.readouterr().err


def test_resume_command_keeps_the_spec_file(
    tmp_path: Path, only_token: None, capsys: pytest.CaptureFixture[str]
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/v1/jobs"):
            return httpx.Response(200, json=job_response())
        return sse([("error", {"code": "provider_unavailable", "message": "q", "retryable": True})])

    dataset = write_dataset(tmp_path)
    one = dataset.read_text("utf-8")
    dataset.write_text("".join(one.replace("Q1", f"Q{i}") for i in range(3)), encoding="utf-8")
    spec = tmp_path / "de bai.md"
    spec.write_bytes(b"x")
    args = cli_args(tmp_path, dataset, "--format", "md", "--spec-file", str(spec))
    assert main(args, transport=httpx.MockTransport(handler)) == 4
    assert f"--spec-file '{spec}'" in capsys.readouterr().err


def test_resume_accepts_old_meta_without_new_keys(
    tmp_path: Path, only_token: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=cli_transport()) == 0
    run_json = tmp_path / "out" / "run.json"
    old = {key: value for key, value in run_meta(tmp_path).items() if key not in NEW_KEYS}
    run_json.write_text(json.dumps(old), "utf-8")
    monkeypatch.setenv("RETRIEVAL_TOP_K", "9")
    assert main(args, transport=cli_transport()) == 0
    # câu trả lời cũ chạy bằng cấu hình không ai ghi lại: không gán cho nó cấu hình hôm nay
    assert not set(NEW_KEYS) & set(run_meta(tmp_path))


def test_resume_refuses_another_retrieval_setting(
    tmp_path: Path,
    only_token: None,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=cli_transport()) == 0
    monkeypatch.setenv("RETRIEVAL_TOP_K", "9")
    assert main(args, transport=cli_transport()) == 2
    assert "retrieval" in capsys.readouterr().err


def test_settings_that_were_never_loaded_are_said(
    tmp_path: Path,
    only_token: None,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    args = cli_args(tmp_path, write_dataset(tmp_path), "--format", "md")
    assert main(args, transport=cli_transport()) == 0
    assert "deploy/.env" in capsys.readouterr().err
    # `.env` đã nạp mà để trống biến thì mặc định là đúng ý
    monkeypatch.setenv("RETRIEVAL_TOP_K", "")
    assert main(args, transport=cli_transport()) == 0
    assert "deploy/.env" not in capsys.readouterr().err
