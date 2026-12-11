"""`X-Request-Id` và token dịch vụ cho các route `/v1/*`."""

import hmac
import json
import logging
import re
import time

from fastapi import Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.logging import log_event, request_id_var

REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{8,128}$")
logger = logging.getLogger("ai.http")


class ApiError(Exception):
    """Lỗi trả về dạng `{code, message}`."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message


class RequestIdMiddleware:
    """Pure ASGI (không dùng BaseHTTPMiddleware để không cản stream SSE ở M1c)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        request_id = headers.get("x-request-id")
        is_v1 = scope["path"].startswith("/v1/")
        if is_v1 and (request_id is None or not REQUEST_ID_RE.fullmatch(request_id)):
            body = json.dumps(
                {"code": "missing_request_id", "message": "Thiếu hoặc sai X-Request-Id"}
            ).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 400,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(body)).encode()),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})
            return
        token = request_id_var.set(request_id)
        started = time.monotonic()
        status = 500

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                if request_id is not None:
                    message["headers"] = [
                        *message.get("headers", []),
                        (b"x-request-id", request_id.encode("latin-1")),
                    ]
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        finally:
            if is_v1:
                log_event(
                    logger,
                    "http_request",
                    method=scope["method"],
                    path=scope["path"],
                    status=status,
                    durationMs=round((time.monotonic() - started) * 1000),
                )
            request_id_var.reset(token)


async def require_service_token(request: Request) -> None:
    expected: str = request.app.state.settings.service_token
    header = request.headers.get("authorization", "")
    scheme, _, supplied = header.partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(supplied.encode(), expected.encode()):
        raise ApiError(401, "unauthorized", "Thiếu hoặc sai token dịch vụ")
