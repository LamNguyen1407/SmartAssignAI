"""Chạy bộ đọc trong tiến trình con để chặn treo, hết RAM và PDF/DOCX độc hại."""

import multiprocessing
import sys
from collections.abc import Callable
from multiprocessing.connection import Connection

from pipelines.readers.document import read_document
from pipelines.readers.types import ReaderError, ReaderLimits, ReadResult

Target = Callable[[str, bytes, ReaderLimits], ReadResult]
_JOIN_GRACE_S = 5


def _child(conn: Connection, target: Target, fmt: str, data: bytes, limits: ReaderLimits) -> None:
    try:
        if sys.platform == "linux" and limits.max_memory_mb is not None:
            import resource

            cap = limits.max_memory_mb * 1024 * 1024
            resource.setrlimit(resource.RLIMIT_AS, (cap, cap))
        try:
            conn.send(("ok", target(fmt, data, limits)))
        except MemoryError:
            conn.send(("error", "limit_exceeded", "memory"))
        except ReaderError as err:
            conn.send(("error", err.code, err.detail))
        except Exception as err:  # noqa: BLE001
            # mọi lỗi của bộ đọc thành parse_failed; không kèm chuỗi lỗi vì có thể chứa chữ của đề
            conn.send(("error", "parse_failed", type(err).__name__))
    finally:
        conn.close()


def read_document_isolated(
    fmt: str,
    data: bytes,
    limits: ReaderLimits,
    *,
    target: Target = read_document,
) -> ReadResult:
    context = multiprocessing.get_context("spawn")
    parent_conn, child_conn = context.Pipe(duplex=False)
    process = context.Process(target=_child, args=(child_conn, target, fmt, data, limits))
    process.start()
    child_conn.close()
    try:
        if not parent_conn.poll(limits.timeout_s):
            process.terminate()
            process.join(_JOIN_GRACE_S)
            if process.is_alive():
                process.kill()
                process.join()
            raise ReaderError("limit_exceeded", "timeout")
        try:
            message = parent_conn.recv()
        except EOFError as err:
            raise ReaderError("parse_failed", "reader crashed") from err
        process.join(_JOIN_GRACE_S)
    finally:
        parent_conn.close()
        if process.is_alive():
            process.kill()
            process.join()
    if message[0] == "ok":
        return message[1]
    raise ReaderError(message[1], message[2])
