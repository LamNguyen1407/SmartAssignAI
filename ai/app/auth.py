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
# Body K5 lớn nhất ≈ 837 nghìn ký tự, mỗi ký tự tối đa 6 byte khi JSON escape (\uXXXX) ≈ 5 MB
MAX_BODY_BYTES = 6 * 1024 * 1024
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
        authenticated = is_v1 and token_matches(
            headers.get("authorization", ""), scope["app"].state.settings.service_token
        )
        if is_v1 and (request_id is None or not REQUEST_ID_RE.fullmatch(request_id)):
            # chưa xác thực thì trả 401 trước, không lộ việc thiếu X-Request-Id
            status, code, message = (
                (400, "missing_request_id", "Thiếu hoặc sai X-Request-Id")
                if authenticated
                else (401, "unauthorized", "Thiếu hoặc sai token dịch vụ")
            )
            await _send_error(send, status, code, message)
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
            # token và kích thước kiểm trước khi gọi app: FastAPI đọc và parse body trước dependency
            if is_v1 and not authenticated:
                await _send_error(send_with_id, 401, "unauthorized", "Thiếu hoặc sai token dịch vụ")
            elif is_v1 and _too_large(headers.get("content-length")):
                await _send_error(send_with_id, 413, "payload_too_large", "Body quá lớn")
            else:
                await self.app(scope, receive, send_with_id)
        finally:
            if is_v1:
                log_event(
                    logger,
                    "http_request",
                    method=scope["method"],
                    path=_logged_path(scope["path"]),
                    status=status,
                    durationMs=round((time.monotonic() - started) * 1000),
                )
        # route lỗi thì không tới đây: uvicorn ghi dòng lỗi trong cùng task, dòng đó cần `requestId`
        request_id_var.reset(token)


def _logged_path(path: str) -> str:
    """Log không giữ id bài của người đã xoá dữ liệu (C18)."""
    prefix = "/v1/assessments/"
    return prefix + "{submissionId}" if path.startswith(prefix) else path


def _too_large(content_length: str | None) -> bool:
    # body chunked (không có Content-Length) không bị chặn ở đây; chỉ bên đã có token mới tới bước này
    return (
        content_length is not None
        and content_length.isdigit()
        and int(content_length) > MAX_BODY_BYTES
    )


async def _send_error(send: Send, status: int, code: str, message: str) -> None:
    body = json.dumps({"code": code, "message": message}).encode()
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


def token_matches(authorization: str, expected: str) -> bool:
    scheme, _, supplied = authorization.partition(" ")
    return scheme.lower() == "bearer" and hmac.compare_digest(supplied.encode(), expected.encode())


async def require_service_token(request: Request) -> None:
    if not token_matches(
        request.headers.get("authorization", ""), request.app.state.settings.service_token
    ):
        raise ApiError(401, "unauthorized", "Thiếu hoặc sai token dịch vụ")
