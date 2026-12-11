"""Kiểu dữ liệu chung của các bộ đọc tài liệu."""

from dataclasses import dataclass

FORMATS: tuple[str, ...] = ("pdf", "docx", "md", "txt")


@dataclass(frozen=True)
class Unit:
    ref: str
    page: int | None
    section_path: tuple[str, ...]
    text: str


@dataclass(frozen=True)
class ReadWarning:
    code: str
    count: int | None = None


@dataclass(frozen=True)
class ReadResult:
    units: tuple[Unit, ...]
    warnings: tuple[ReadWarning, ...]


class ReaderError(Exception):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code, detail)
        self.code = code
        self.detail = detail


@dataclass(frozen=True)
class ReaderLimits:
    max_units: int = 500
    max_chars: int = 1_500_000
    docx_max_uncompressed_bytes: int = 52_428_800
    docx_max_entries: int = 2000
    timeout_s: float = 60.0
    max_memory_mb: int | None = 1024


DEFAULT_LIMITS = ReaderLimits()
