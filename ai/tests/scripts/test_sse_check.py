"""Đo SSE: câu trả lời phải tới dần, không tới một lần ở cuối (M6f Task 4)."""

import json
import time
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler

import httpx
import pytest
from local_http import reply, serve

from scripts import sse_check
from scripts.sse_check import is_streamed, measure_stream

PASSWORD = "Gia-Mat-Khau-1!"
SESSION = "665f00000000000000000701"
COOKIES = (("Set-Cookie", "accessToken=cookie-gia; Path=/; HttpOnly"),)
STEP = ("step", {"name": "generate"})
DELTA = ("delta", {"text": "Theo mục 3.2"})
FINAL = ("final", {"status": "answered"})


@contextmanager
def backend(
    *,
    before_final_s: float = 0.0,
    buffered: bool = False,
    frames: tuple[tuple[str, dict], ...] = (STEP, DELTA, FINAL),
    cookies: tuple[tuple[str, str], ...] = COOKIES,
    stream_type: str = "text/event-stream; charset=utf-8",
) -> Iterator[str]:
    def handle(request: BaseHTTPRequestHandler, body: dict) -> None:
        if request.path == "/api/auth/login":
            ok = body == {"identifier": "demo", "password": PASSWORD}
            reply(request, 201 if ok else 400, {}, headers=cookies if ok else ())
        elif "accessToken=cookie-gia" not in request.headers.get("Cookie", ""):
            reply(request, 401, {})
        elif request.path == "/api/chat/sessions":
            reply(request, 201, {"data": {"_id": SESSION, "for": body["assignmentId"]}})
        elif request.path == f"/api/chat/sessions/{SESSION}/messages/stream":
            assert body["question"]
            request.send_response(200)
            request.send_header("Content-Type", stream_type)
            request.end_headers()
            pending = b""
            for event, data in frames:
                if event == "final":
                    time.sleep(before_final_s)
                pending += f"event: {event}\ndata: {json.dumps(data)}\n\n".encode()
                if not buffered:
                    request.wfile.write(pending)
                    pending = b""
            request.wfile.write(pending)
        else:
            reply(request, 404, {})

    with serve(handle) as port:
        yield f"http://127.0.0.1:{port}/api"


def measure(base: str) -> sse_check.StreamTiming:
    return measure_stream(
        base, identifier="demo", password=PASSWORD, assignment_id="a", question="Hỏi?"
    )


@pytest.fixture(autouse=True)
def smoke_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SMOKE_IDENTIFIER", "demo")
    monkeypatch.setenv("SMOKE_PASSWORD", PASSWORD)


def test_is_streamed() -> None:
    assert is_streamed(0.2, 2.5) is True
    assert is_streamed(2.4, 2.5) is False
    assert is_streamed(2.4, 2.5, min_gap_s=0.05) is True


def test_measures_a_streamed_answer() -> None:
    with backend(before_final_s=0.3) as base:
        timing = measure(base)
    assert timing.final_s - timing.first_delta_s >= 0.25
    assert timing.events == 3
    assert timing.set_cookie_secure is False


def test_a_buffered_answer_has_no_gap() -> None:
    with backend(before_final_s=0.3, buffered=True) as base:
        timing = measure(base)
    assert timing.first_delta_s >= 0.25
    assert timing.final_s - timing.first_delta_s < 0.1


def test_every_cookie_must_be_secure() -> None:
    plain, secure = COOKIES[0], ("Set-Cookie", "refreshToken=x; HttpOnly; Secure")
    with backend(cookies=(plain, secure)) as base:
        assert measure(base).set_cookie_secure is False


@pytest.mark.parametrize(
    ("options", "message"),
    [
        ({"frames": (STEP, DELTA)}, "final"),
        ({"frames": (STEP, FINAL)}, "delta"),
        ({"frames": (DELTA, ("error", {"code": "provider_unavailable"}))}, "provider_unavailable"),
        ({"stream_type": "text/html"}, "text/event-stream"),
        ({"cookies": ()}, "HTTP 401"),
    ],
)
def test_an_incomplete_stream_is_an_error(options: dict, message: str) -> None:
    with backend(**options) as base, pytest.raises(sse_check.CheckError, match=message):
        measure(base)


def test_exit_codes_and_output(capsys: pytest.CaptureFixture[str]) -> None:
    with backend(before_final_s=1.2) as base:
        assert sse_check.main(["--base", base, "--assignment", "a"]) == 0
    streamed = capsys.readouterr()
    for name in ("first_delta_s", "final_s", "events", "streamed"):
        assert name in streamed.out

    with backend(before_final_s=1.2, buffered=True) as base:
        assert sse_check.main(["--base", base, "--assignment", "a"]) == 1
    # Cổng vừa đóng: không ai nghe.
    assert sse_check.main(["--base", base, "--assignment", "a"]) == 1
    rest = capsys.readouterr()
    assert httpx.ConnectError.__name__ in rest.err

    output = streamed.out + streamed.err + rest.out + rest.err
    assert PASSWORD not in output and "cookie-gia" not in output


@pytest.mark.parametrize("name", ["SMOKE_IDENTIFIER", "SMOKE_PASSWORD"])
def test_missing_env_exit_2(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], name: str
) -> None:
    monkeypatch.delenv(name)
    assert sse_check.main(["--base", "http://127.0.0.1:1", "--assignment", "a"]) == 2
    output = "".join(capsys.readouterr())
    assert name in output and PASSWORD not in output
