"""Chạy bộ đọc trong tiến trình con để chặn treo, hết RAM và PDF/DOCX độc hại."""

from collections.abc import Callable

from pipelines.isolation import (
    ChildDied,
    ChildMemoryError,
    ChildRaised,
    ChildTimeout,
    IsolatedCalls,
)
from pipelines.readers.document import read_document
from pipelines.readers.types import ReaderError, ReaderLimits, ReadResult

Target = Callable[[str, bytes, ReaderLimits], ReadResult]


def _read(
    target: Target, fmt: str, data: bytes, limits: ReaderLimits
) -> ReadResult | tuple[str, str]:
    """Lỗi có mã của bộ đọc đi qua ranh giới tiến trình dưới dạng `(code, detail)`."""
    try:
        return target(fmt, data, limits)
    except ReaderError as err:
        return err.code, err.detail


def read_document_isolated(
    fmt: str,
    data: bytes,
    limits: ReaderLimits,
    *,
    target: Target = read_document,
) -> ReadResult:
    with IsolatedCalls(_read, max_memory_mb=limits.max_memory_mb) as child:
        try:
            result = child.call(target, fmt, data, limits, timeout_s=limits.timeout_s)
        except ChildTimeout as err:
            raise ReaderError("limit_exceeded", "timeout") from err
        except ChildMemoryError as err:
            raise ReaderError("limit_exceeded", "memory") from err
        except ChildRaised as err:
            # không kèm chữ của lỗi vì có thể chứa chữ của đề
            raise ReaderError("parse_failed", str(err)) from err
        except ChildDied as err:
            raise ReaderError("parse_failed", "reader crashed") from err
    if isinstance(result, tuple):
        raise ReaderError(*result)
    return result
