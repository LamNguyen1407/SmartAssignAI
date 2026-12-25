"""Log JSON một dòng; `requestId` lấy từ contextvar."""

import json
import logging
import re
import traceback
from contextvars import ContextVar
from datetime import UTC, datetime

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)
# Đệ quy quá sâu có cả nghìn khung; các khung cuối là chỗ ném lỗi.
MAX_FRAMES = 30
# Mọi logger của repo nằm dưới tên này.
OWN_LOGGER = "ai"


def error_fields(err: BaseException) -> dict[str, object]:
    """Kiểu lỗi và vị trí, kèm các lỗi gây ra nó.

    Không có thông báo của ngoại lệ: nó có thể chứa câu hỏi, bài nộp hay chữ của đề.
    """
    fields = _type_and_frames(err)
    causes = []
    seen = {id(err)}
    pending = _direct_causes(err)
    while pending:
        cause = pending.pop(0)
        if id(cause) in seen:
            continue
        seen.add(id(cause))
        causes.append(_type_and_frames(cause))
        pending += _direct_causes(cause)
    if causes:
        fields["causes"] = causes
    return fields


def _type_and_frames(err: BaseException) -> dict[str, object]:
    frames = traceback.extract_tb(err.__traceback__, limit=-MAX_FRAMES)
    return {
        "error": type(err).__name__,
        "frames": [f"{f.filename}:{f.lineno} {f.name}" for f in frames],
    }


def _direct_causes(err: BaseException) -> list[BaseException]:
    members = list(err.exceptions) if isinstance(err, BaseExceptionGroup) else []
    return members + ([err.__cause__] if err.__cause__ is not None else [])


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        fields = getattr(record, "fields", {})
        event = record.getMessage()
        if record.name == "asyncio":
            # sau `(` hoặc ở dòng sau là repr của task và tham số, có thông báo của lỗi
            event = re.split(r"[(\n]", event, maxsplit=1)[0]
        payload = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "event": event,
            "requestId": request_id_var.get(),
            **fields,
        }
        if record.exc_info and record.exc_info[1] is not None:
            # log của thư viện (uvicorn, asyncio); code của repo tự gọi `error_fields`
            payload.update(error_fields(record.exc_info[1]))
        return json.dumps(payload, ensure_ascii=False, default=str)


class _JsonStreamHandler(logging.StreamHandler):
    """Handler của chính module này, để cấu hình lại không xoá handler của bên khác."""


def _keep(record: logging.LogRecord) -> bool:
    """Dòng debug của thư viện (groq, pymongo…) chứa nguyên prompt, bài nộp và lệnh MongoDB."""
    return record.levelno >= logging.INFO or record.name.startswith(f"{OWN_LOGGER}.")


def configure_logging(level: str) -> None:
    """`level` dưới INFO chỉ áp dụng cho logger của repo."""
    handler = _JsonStreamHandler()
    handler.addFilter(_keep)  # cả khi thư viện tự đặt mức DEBUG cho logger của nó
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    for existing in list(root.handlers):
        if isinstance(existing, _JsonStreamHandler):
            root.removeHandler(existing)
    root.addHandler(handler)
    own = logging.getLogger(OWN_LOGGER)
    own.setLevel(level)
    root.setLevel(max(own.level, logging.INFO))
    # uvicorn có handler riêng, in nguyên traceback kèm thông báo của lỗi: cho nó đi qua handler trên
    uvicorn_logger = logging.getLogger("uvicorn")
    uvicorn_logger.handlers.clear()
    uvicorn_logger.propagate = True
    # access log in cả đường dẫn, có submissionId; không dựa vào cờ `--no-access-log` của lệnh khởi động
    logging.getLogger("uvicorn.access").disabled = True


def log_event(logger: logging.Logger, event: str, **fields: object) -> None:
    logger.info(event, extra={"fields": fields})
