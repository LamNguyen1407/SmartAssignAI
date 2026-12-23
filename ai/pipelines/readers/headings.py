"""Nhận tiêu đề đánh số (`3.2. Tên mục`) trong văn bản không có cú pháp Markdown."""

import re
from collections.abc import Sequence

_CANDIDATE = re.compile(r"^\s{0,3}(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s+(\S.{1,118})$")
_SECTION_NO = re.compile(r"^\s*(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s")
_MARKED_HEADING = re.compile(r"^#+ (\d.*)$", re.MULTILINE)
_BAD_ENDINGS = (".", ",", ";")


class NumberedHeadingDetector:
    """Nhận từng dòng theo thứ tự đọc; trả `(cấp, dòng đã strip)` nếu là tiêu đề."""

    def __init__(self) -> None:
        self._last: tuple[int, ...] | None = None
        self._list_counter: int | None = None

    def feed(self, line: str) -> tuple[int, str] | None:
        match = _CANDIDATE.match(line)
        if match is None:
            self._on_non_candidate(line)
            return None
        number = tuple(int(part) for part in match.group(1).split("."))
        if match.group(2).rstrip().endswith(_BAD_ENDINGS):
            # numbered sentence: never a heading, but it belongs to a list run
            if len(number) == 1 and (
                self._list_counter is None or number[0] == self._list_counter + 1
            ):
                self._list_counter = number[0]
            else:
                self._list_counter = None
            return None
        if self._list_counter is not None and number == (self._list_counter + 1,):
            self._list_counter = number[0]
            return None
        if self._is_successor(number):
            self._last = number
            self._list_counter = None
            return len(number), line.strip()
        if len(number) == 1:
            self._list_counter = number[0]
        return None

    def _on_non_candidate(self, line: str) -> None:
        if not line.strip() or line.startswith("  "):
            return
        self._list_counter = None

    def _is_successor(self, number: tuple[int, ...]) -> bool:
        last = self._last
        if last is None:
            return number == (1,)
        if len(number) == len(last) + 1:
            return number == last + (1,)
        if len(number) <= len(last):
            depth = len(number)
            return number[:-1] == last[: depth - 1] and number[-1] == last[depth - 1] + 1
        return False


def section_no(section_path: Sequence[str]) -> str | None:
    for element in reversed(section_path):
        match = _SECTION_NO.match(element)
        if match:
            return match.group(1)
    return None


def marked_headings(page_text: str) -> list[str]:
    """Các tiêu đề `read_pdf` đã đánh dấu trong văn bản một trang, theo thứ tự đọc."""
    return _MARKED_HEADING.findall(page_text)
