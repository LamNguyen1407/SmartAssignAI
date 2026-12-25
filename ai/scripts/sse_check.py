"""Đo câu trả lời hỏi đáp có tới dần qua proxy hay bị gom lại rồi tới một lần ở cuối.

Đăng nhập bằng `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD` (không in ra), mở một phiên mới, hỏi một câu.
Model phải trả chậm thì mới phân biệt được: `FAKE_LLM_CHUNK_DELAY_MS=200` với model giả.
"""

import argparse
import json
import os
import sys
import time
from dataclasses import dataclass

import httpx

from evaluation.sse import SseFrame, SseParser

_REQUIRED_ENV = ("SMOKE_IDENTIFIER", "SMOKE_PASSWORD")
_QUESTION = "Hàm calculateFee tính tiền điện và phí chiếm chỗ thế nào?"


class CheckError(Exception):
    """Không đo được; thông báo không chứa mật khẩu, cookie hay thân response."""


@dataclass(frozen=True)
class StreamTiming:
    first_delta_s: float
    final_s: float
    events: int
    set_cookie_secure: bool


def is_streamed(first_delta_s: float, final_s: float, *, min_gap_s: float = 1.0) -> bool:
    return final_s - first_delta_s >= min_gap_s


def measure_stream(
    base_url: str,
    *,
    identifier: str,
    password: str,
    assignment_id: str,
    question: str,
    timeout_s: float = 60.0,
) -> StreamTiming:
    """Thời gian tính từ lúc gửi câu hỏi."""
    with httpx.Client(base_url=base_url, timeout=timeout_s) as client:
        login = client.post("/auth/login", json={"identifier": identifier, "password": password})
        _require_success(login, "POST /auth/login")
        cookies = login.headers.get_list("set-cookie")
        session = client.post("/chat/sessions", json={"assignmentId": assignment_id})
        _require_success(session, "POST /chat/sessions")
        path = f"/chat/sessions/{session.json()['data']['_id']}/messages/stream"

        parser = SseParser()
        first_delta_s: float | None = None
        events = 0
        started = time.monotonic()
        with client.stream("POST", path, json={"question": question}) as response:
            _require_success(response, "POST /chat/sessions/:id/messages/stream")
            if not response.headers.get("content-type", "").startswith("text/event-stream"):
                raise CheckError("response không phải text/event-stream")
            for chunk in response.iter_text():
                elapsed = time.monotonic() - started
                # Hạn của httpx chỉ tính giữa hai lần đọc.
                if elapsed > timeout_s:
                    raise CheckError(f"stream chưa xong sau {timeout_s:g} s")
                for frame in parser.feed(chunk):
                    events += 1
                    if frame.event == "error":
                        raise CheckError(f"stream kết thúc bằng error: {_code(frame)}")
                    if frame.event == "delta" and first_delta_s is None:
                        first_delta_s = elapsed
                    if frame.event == "final":
                        if first_delta_s is None:
                            raise CheckError("stream không có delta nào trước final")
                        return StreamTiming(
                            first_delta_s=first_delta_s,
                            final_s=elapsed,
                            events=events,
                            set_cookie_secure=bool(cookies) and all(map(_is_secure, cookies)),
                        )
    raise CheckError("stream hết mà không có final")


def _require_success(response: httpx.Response, label: str) -> None:
    if not response.is_success:
        raise CheckError(f"{label} → HTTP {response.status_code}")


def _code(frame: SseFrame) -> str:
    return str(json.loads(frame.data).get("code", ""))


def _is_secure(set_cookie: str) -> bool:
    return "secure" in {part.strip().lower() for part in set_cookie.split(";")[1:]}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, help="vd http://127.0.0.1:8080/api")
    parser.add_argument("--assignment", required=True, help="id bài tập lớn đang mở")
    args = parser.parse_args(argv)

    missing = [name for name in _REQUIRED_ENV if not os.environ.get(name, "").strip()]
    if missing:
        print(f"Thiếu biến môi trường: {', '.join(missing)}", file=sys.stderr)
        return 2
    try:
        timing = measure_stream(
            args.base,
            identifier=os.environ["SMOKE_IDENTIFIER"].strip(),
            password=os.environ["SMOKE_PASSWORD"],
            assignment_id=args.assignment,
            question=_QUESTION,
        )
    except (CheckError, httpx.HTTPError) as error:
        print(f"Không đo được: {type(error).__name__}: {error}", file=sys.stderr)
        return 1
    streamed = is_streamed(timing.first_delta_s, timing.final_s)
    print(f"first_delta_s={timing.first_delta_s:.2f}")
    print(f"final_s={timing.final_s:.2f}")
    print(f"events={timing.events}")
    print(f"set_cookie_secure={str(timing.set_cookie_secure).lower()}")
    print("streamed" if streamed else "buffered: delta đầu tới sát final")
    return 0 if streamed else 1


if __name__ == "__main__":
    raise SystemExit(main())
