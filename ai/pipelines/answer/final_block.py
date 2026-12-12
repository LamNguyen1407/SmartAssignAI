"""Khối cuối do model viết (C4): tách khỏi văn xuôi khi stream và phân tích sau khi xong."""

import re
from dataclasses import dataclass

from pipelines.answer.schemas import ANSWER_STATUSES, FINAL_BLOCK_MARKER

MAX_SOURCES = 10
MAX_TITLE_CHARS = 80

# khoảng trắng rồi một tiền tố thật sự của dấu, ở cuối phần chưa xả
_PARTIAL_MARKER = re.compile(
    r"\s*(?:"
    + "|".join(re.escape(FINAL_BLOCK_MARKER[:k]) for k in range(1, len(FINAL_BLOCK_MARKER)))
    + r")?$"
)
# ref trần (`s7`) hoặc trong ngoặc vuông như dấu trích dẫn của văn xuôi (`[s7]`)
_SOURCE_LINE = re.compile(r"^[-*]?\s*(\[)?([psbf]\d{1,4})(?(1)\])\s*[:|]\s*[\"“](.+?)[\"”]\s*$")


class FinalBlockSplitter:
    """Xả văn xuôi ngay khi chắc chắn không thuộc dấu `[[NGUON]]`; phần sau dấu là khối cuối."""

    def __init__(self) -> None:
        self._pending = ""
        self._block: str | None = None

    def feed(self, text: str) -> str:
        if self._block is not None:
            self._block += text
            return ""
        self._pending += text
        index = self._pending.find(FINAL_BLOCK_MARKER)
        if index >= 0:
            prose = self._pending[:index].rstrip()
            self._block = self._pending[index + len(FINAL_BLOCK_MARKER) :]
            self._pending = ""
            return prose
        match = _PARTIAL_MARKER.search(self._pending)
        keep_from = match.start() if match else len(self._pending)
        released, self._pending = self._pending[:keep_from], self._pending[keep_from:]
        return released

    def finish(self) -> tuple[str, str]:
        if self._block is not None:
            return "", self._block
        prose, self._pending = self._pending.rstrip(), ""
        return prose, ""


@dataclass(frozen=True)
class SourceLine:
    ref: str
    quote: str


@dataclass(frozen=True)
class FinalBlock:
    status: str | None
    title: str | None
    sources: tuple[SourceLine, ...]


def parse_final_block(raw: str) -> FinalBlock:
    status: str | None = None
    title: str | None = None
    sources: list[SourceLine] = []
    for line in raw.splitlines():
        stripped = line.strip()
        source = _SOURCE_LINE.match(stripped)
        if source is not None:
            if len(sources) < MAX_SOURCES:
                sources.append(SourceLine(source.group(2), source.group(3).strip()))
            continue
        key, sep, value = stripped.partition(":")
        if not sep:
            continue
        key, value = key.strip().lower(), value.strip()
        if key == "status" and value and status is None:
            status = value.lower() if value.lower() in ANSWER_STATUSES else value
        elif key == "title" and value and title is None:
            title = value[:MAX_TITLE_CHARS].strip() or None
    return FinalBlock(status=status, title=title, sources=tuple(sources))
