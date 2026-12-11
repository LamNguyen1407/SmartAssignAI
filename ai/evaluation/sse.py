"""Bộ tách khung SSE theo đoạn "Khung SSE" của K6 (chỉ mục M1)."""

import re
from dataclasses import dataclass

_EOL = re.compile(r"\r\n|\r|\n")


@dataclass(frozen=True)
class SseFrame:
    event: str
    data: str


class SseParser:
    def __init__(self) -> None:
        self._buffer = ""
        self._event: str | None = None
        self._data: list[str] = []

    def feed(self, chunk: str) -> list[SseFrame]:
        self._buffer += chunk
        return self._drain(final=False)

    def finish(self) -> list[SseFrame]:
        """Hết stream: `\\r` đang chờ thành dấu kết dòng; dòng và khung dở bị bỏ."""
        frames = self._drain(final=True)
        self._buffer = ""
        self._event, self._data = None, []
        return frames

    def _drain(self, *, final: bool) -> list[SseFrame]:
        frames: list[SseFrame] = []
        buffer, position = self._buffer, 0
        while (match := _EOL.search(buffer, position)) is not None:
            if match.group() == "\r" and match.end() == len(buffer) and not final:
                break  # có thể là nửa đầu của \r\n
            self._line(buffer[position : match.start()], frames)
            position = match.end()
        self._buffer = buffer[position:]
        return frames

    def _line(self, line: str, frames: list[SseFrame]) -> None:
        if line == "":
            if self._data:
                frames.append(SseFrame(self._event or "message", "\n".join(self._data)))
            self._event, self._data = None, []
            return
        if line.startswith(":"):
            return
        name, _, value = line.partition(":")
        value = value.removeprefix(" ")
        if name == "event":
            self._event = value
        elif name == "data":
            self._data.append(value)
