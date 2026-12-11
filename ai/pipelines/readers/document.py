"""Điểm vào của các bộ đọc: chọn bộ đọc theo định dạng."""

from pipelines.readers.markdown import split_markdown
from pipelines.readers.types import DEFAULT_LIMITS, ReaderError, ReaderLimits, ReadResult


def read_document(fmt: str, data: bytes, limits: ReaderLimits = DEFAULT_LIMITS) -> ReadResult:
    """Đọc `data` theo `fmt` (một trong `FORMATS`); định dạng khác là lỗi lập trình (`ValueError`)."""
    if fmt in ("md", "txt"):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError as err:
            raise ReaderError("parse_failed", "not utf-8") from err
        return split_markdown(text, limits)
    if fmt == "pdf":
        from pipelines.readers.pdf import read_pdf

        return read_pdf(data, limits)
    if fmt == "docx":
        from pipelines.readers.docx import read_docx

        return read_docx(data, limits)
    raise ValueError(f"unsupported format: {fmt!r}")
