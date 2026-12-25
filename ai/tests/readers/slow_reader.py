"""Bộ đọc giả cho test cách ly; hàm cấp module để tiến trình `spawn` import được."""

import os
import sys
import time

from pipelines.readers.types import ReaderError, ReaderLimits, ReadResult


def sleep_forever(fmt: str, data: bytes, limits: ReaderLimits) -> ReadResult:
    time.sleep(3600)
    raise AssertionError("unreachable")


def raise_encrypted(fmt: str, data: bytes, limits: ReaderLimits) -> ReadResult:
    raise ReaderError("encrypted")


def raise_runtime_error(fmt: str, data: bytes, limits: ReaderLimits) -> ReadResult:
    raise RuntimeError("boom")


def exit_hard(fmt: str, data: bytes, limits: ReaderLimits) -> ReadResult:
    os._exit(1)


def allocate_huge(fmt: str, data: bytes, limits: ReaderLimits) -> ReadResult:
    blob = bytearray(4 * 1024**3)
    return ReadResult(units=(), warnings=(str(len(blob)),))  # type: ignore[arg-type]


def loaded_reader_libraries(fmt: str, data: bytes, limits: ReaderLimits) -> ReadResult:
    """Chạy sau khi trần bộ nhớ đã đặt: báo thư viện đọc nào đã nạp trước lúc đó."""
    raise ReaderError("parse_failed", ",".join(n for n in ("pypdf", "docx") if n in sys.modules))
