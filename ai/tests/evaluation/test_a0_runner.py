import json
from dataclasses import asdict
from pathlib import Path

import httpx
import pytest

from evaluation.a0_runner import A0Result, AuthError, BackendClient, load_results, main, run_a0
from evaluation.dataset import Question, Turn

BASE = "http://backend.test"
PASSWORD = "s3cret-pw"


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


class FakeClock:
    def __init__(self, ticks: list[float]):
        self.ticks = iter(ticks)

    def __call__(self) -> float:
        return next(self.ticks)


def make_client(handler) -> BackendClient:
    return BackendClient(BASE, transport=httpx.MockTransport(handler))


def ok(answer: str = "ans", session: str = "sess-1") -> httpx.Response:
    return httpx.Response(200, json={"answer": answer, "chatSessionID": session})


def lines(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]


def asked_text(request: httpx.Request) -> str:
    return json.loads(request.content)["question"]


def test_login_posts_identifier_and_reuses_cookie():
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/auth/login":
            return httpx.Response(200, json={}, headers={"set-cookie": "accessToken=tok; Path=/"})
        return ok()

    client = make_client(handler)
    client.login("user1", PASSWORD)
    client.ask("c1", "hi", None)
    assert json.loads(seen[0].content) == {"identifier": "user1", "password": PASSWORD}
    assert "accessToken=tok" in seen[1].headers["cookie"]
    assert json.loads(seen[1].content) == {"question": "hi", "courseId": "c1"}


def test_login_failure_raises_auth_error_without_password():
    client = make_client(lambda r: httpx.Response(401, json={"message": "bad"}))
    with pytest.raises(AuthError) as err:
        client.login("user1", PASSWORD)
    assert PASSWORD not in str(err.value)


def test_records_answer_latency_and_session(tmp_path: Path):
    out = tmp_path / "results.jsonl"
    client = make_client(lambda r: ok("câu trả lời", "s9"))
    results = run_a0([question("a")], client, "c1", out, clock=FakeClock([1.0, 1.25]))
    assert results[0] == A0Result("a", "câu trả lời", 250.0, 200, "s9", None, 1)
    assert lines(out)[0]["latency_ms"] == 250.0
    assert "câu trả lời" in out.read_text(encoding="utf-8")


def test_multi_turn_replays_user_turns_in_one_session(tmp_path: Path):
    bodies: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return ok(session="sess-A")

    history = (Turn("user", "u1"), Turn("assistant", "a1"), Turn("user", "u2"))
    out = tmp_path / "results.jsonl"
    results = run_a0([question("a", history)], make_client(handler), "c1", out)
    assert [b["question"] for b in bodies] == ["u1", "u2", "Câu a?"]
    assert "chatSessionID" not in bodies[0]
    assert bodies[1]["chatSessionID"] == "sess-A"
    assert bodies[2]["chatSessionID"] == "sess-A"
    assert results[0].requests == 3


def test_http_503_is_recorded_and_run_continues(tmp_path: Path):
    def handler(request: httpx.Request) -> httpx.Response:
        if "Câu a" in asked_text(request):
            return httpx.Response(503, text="x" * 500)
        return ok()

    out = tmp_path / "results.jsonl"
    results = run_a0([question("a"), question("b")], make_client(handler), "c1", out)
    assert results[0].error == "HTTP 503: " + "x" * 200
    assert results[0].answer is None
    assert results[1].error is None


def test_timeout_is_recorded_and_run_continues(tmp_path: Path):
    def handler(request: httpx.Request) -> httpx.Response:
        if "Câu a" in asked_text(request):
            raise httpx.ReadTimeout("too slow")
        return ok()

    results = run_a0(
        [question("a"), question("b")], make_client(handler), "c1", tmp_path / "r.jsonl"
    )
    assert results[0].error == "ReadTimeout: too slow"
    assert results[1].error is None


def test_401_mid_run_raises_and_keeps_earlier_lines(tmp_path: Path):
    def handler(request: httpx.Request) -> httpx.Response:
        if "Câu b" in asked_text(request):
            return httpx.Response(401)
        return ok()

    out = tmp_path / "results.jsonl"
    with pytest.raises(AuthError):
        run_a0([question("a"), question("b"), question("c")], make_client(handler), "c1", out)
    assert [x["id"] for x in lines(out)] == ["a"]


def test_resume_skips_done_and_retries_errors(tmp_path: Path):
    out = tmp_path / "results.jsonl"
    asked: list[str] = []
    fail = {"on": True}

    def handler(request: httpx.Request) -> httpx.Response:
        text = asked_text(request)
        asked.append(text)
        if "Câu b" in text and fail["on"]:
            return httpx.Response(503, text="down")
        return ok()

    qs = [question("a"), question("b")]
    run_a0(qs, make_client(handler), "c1", out)
    fail["on"] = False
    asked.clear()
    run_a0(qs, make_client(handler), "c1", out)
    assert asked == ["Câu b?"]
    final = load_results(out)
    assert final["b"].error is None and final["a"].error is None


def test_load_results_missing_file_is_empty(tmp_path: Path):
    assert load_results(tmp_path / "none.jsonl") == {}


def _line(qid: str) -> str:
    return json.dumps(asdict(A0Result(qid, "x", "answered", 200, 1.0, None, 1))) + "\n"


def test_load_results_ignores_truncated_last_line(tmp_path: Path):
    out = tmp_path / "results.jsonl"
    out.write_text(_line("a") + '{"id": "b", "ans', encoding="utf-8")
    assert list(load_results(out)) == ["a"]


def test_load_results_bad_middle_line_names_file_and_line(tmp_path: Path):
    out = tmp_path / "results.jsonl"
    out.write_text(_line("a") + "{broken\n" + _line("c"), encoding="utf-8")
    with pytest.raises(ValueError, match=r"results\.jsonl:2"):
        load_results(out)


def test_resume_after_truncated_line_retries_that_question(tmp_path: Path):
    out = tmp_path / "results.jsonl"
    out.write_text(_line("a") + '{"id": "b", "ans', encoding="utf-8")
    asked: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(asked_text(request))
        return ok()

    run_a0([question("a"), question("b")], make_client(handler), "c1", out)
    assert asked == ["Câu b?"]
    assert set(load_results(out)) == {"a", "b"}


def test_each_result_is_flushed_before_next_question(tmp_path: Path):
    out = tmp_path / "results.jsonl"
    counts: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if "Câu b" in asked_text(request):
            counts.append(len(lines(out)))
        return ok()

    run_a0([question("a"), question("b")], make_client(handler), "c1", out)
    assert counts == [1]


def test_cli_run_reports_missing_credentials(monkeypatch, capsys, tmp_path: Path):
    monkeypatch.delenv("A0_IDENTIFIER", raising=False)
    monkeypatch.delenv("A0_PASSWORD", raising=False)
    code = main(
        [
            "run",
            "--base-url",
            BASE,
            "--course-id",
            "c1",
            "--dataset",
            str(tmp_path / "d.jsonl"),
            "--out-dir",
            str(tmp_path),
        ]
    )
    captured = capsys.readouterr()
    assert code == 2
    assert "A0_PASSWORD" in captured.out + captured.err


def test_cli_run_names_questions_whose_old_score_was_dropped(monkeypatch, capsys, tmp_path: Path):
    row = {
        "id": "a",
        "assignment": "sample",
        "specVersion": "1",
        "category": "lookup",
        "question": "Câu a?",
        "referenceAnswer": "ref",
        "sourceSections": ["1"],
        "sourcePages": [],
        "expectedStatus": "answered",
        "split": "dev",
    }
    dataset = tmp_path / "d.jsonl"
    dataset.write_text(json.dumps(row, ensure_ascii=False) + "\n", encoding="utf-8")
    failed = A0Result("a", None, None, 503, None, "HTTP 503: x", 1)
    (tmp_path / "results.jsonl").write_text(json.dumps(asdict(failed)) + "\n", encoding="utf-8")
    (tmp_path / "grading.csv").write_text(
        "id,category,question,referenceAnswer,answer,score\n"
        "a,lookup,Câu a?,ref,[LỖI] HTTP 503: x,0\n",
        encoding="utf-8-sig",
    )
    monkeypatch.setenv("A0_IDENTIFIER", "user1")
    monkeypatch.setenv("A0_PASSWORD", PASSWORD)
    monkeypatch.setattr(
        "evaluation.a0_runner.BackendClient",
        lambda base_url: BackendClient(base_url, transport=httpx.MockTransport(lambda r: ok())),
    )

    code = main(
        ["run", "--base-url", BASE, "--course-id", "c1"]
        + ["--dataset", str(dataset), "--out-dir", str(tmp_path)]
    )

    assert code == 0
    assert "chấm lại: a" in capsys.readouterr().out


def test_cli_rejects_empty_out_dir(capsys, tmp_path: Path):
    # OUT chưa đặt trong terminal mới thành "--out-dir ''", tức thư mục hiện tại.
    with pytest.raises(SystemExit) as exit_info:
        main(["summarize", "--dataset", str(tmp_path / "d.jsonl"), "--out-dir", ""])
    assert exit_info.value.code == 2
    assert "--out-dir" in capsys.readouterr().err
