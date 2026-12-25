"""Máy chủ HTTP thật trên cổng ngẫu nhiên của máy này, cho test của các script kiểm."""

import contextlib
import json
import threading
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

Handle = Callable[[BaseHTTPRequestHandler, dict], None]


def reply(
    request: BaseHTTPRequestHandler,
    status: int,
    body: object = None,
    *,
    headers: tuple[tuple[str, str], ...] = (),
    content_type: str = "application/json",
) -> None:
    payload = body.encode() if isinstance(body, str) else json.dumps(body).encode()
    request.send_response(status)
    for name, value in (("Content-Type", content_type), *headers):
        request.send_header(name, value)
    request.send_header("Content-Length", str(len(payload)))
    request.end_headers()
    request.wfile.write(payload)


@contextlib.contextmanager
def serve(handle: Handle) -> Iterator[int]:
    """Chạy `handle(request, body)` cho mọi GET, POST; trả về cổng."""

    class Handler(BaseHTTPRequestHandler):
        def _run(self) -> None:
            data = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            handle(self, json.loads(data) if data else {})

        do_GET = do_POST = _run

        def log_message(self, *_args: object) -> None:
            return None

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server.server_port
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
