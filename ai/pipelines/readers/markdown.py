"""Tách Markdown/TXT thành các đơn vị theo tiêu đề; dùng chung cho MD, TXT và DOCX."""

import re
import unicodedata

from pipelines.readers.headings import NumberedHeadingDetector
from pipelines.readers.types import (
    DEFAULT_LIMITS,
    ReaderError,
    ReaderLimits,
    ReadResult,
    ReadWarning,
    Unit,
)

BLOCK_TARGET_CHARS = 1500

_FENCE_OPEN = re.compile(r"^\s{0,3}(`{3,}|~{3,})")
_ATX = re.compile(r"^\s{0,3}(#{1,6})\s+(\S.*?)(?:\s+#+)?\s*$")
_SETEXT = re.compile(r"^\s{0,3}(=+|-+)\s*$")
_TABLE_SEPARATOR = re.compile(r"^\|?\s*:?-{3,}")
_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")


def _fence_states(lines: list[str]) -> list[bool]:
    """True cho dòng nằm trong khối rào (kể cả dòng mở và đóng)."""
    states: list[bool] = []
    fence: str | None = None
    for line in lines:
        if fence is None:
            match = _FENCE_OPEN.match(line)
            if match:
                fence = match.group(1)
                states.append(True)
            else:
                states.append(False)
            continue
        states.append(True)
        stripped = line.strip()
        if len(stripped) >= len(fence) and set(stripped) == {fence[0]}:
            fence = None
    return states


def _find_headings(lines: list[str], in_fence: list[bool]) -> list[tuple[int, int, str, int]]:
    """Danh sách `(dòng đầu, cấp, tiêu đề, số dòng của tiêu đề)` theo ATX và setext."""
    found: list[tuple[int, int, str, int]] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        if in_fence[index]:
            index += 1
            continue
        atx = _ATX.match(line)
        if atx:
            found.append((index, len(atx.group(1)), atx.group(2).strip(), 1))
            index += 1
            continue
        if (
            index + 1 < len(lines)
            and not in_fence[index + 1]
            and line.strip()
            and "|" not in line
            and not line.lstrip().startswith(("-", "*", "+", ">"))
            and (underline := _SETEXT.match(lines[index + 1])) is not None
            and (len(underline.group(1)) >= 2 or underline.group(1) == "=")
        ):
            level = 1 if underline.group(1)[0] == "=" else 2
            found.append((index, level, line.strip(), 2))
            index += 2
            continue
        index += 1
    return found


def _find_numbered_headings(
    lines: list[str], in_fence: list[bool]
) -> list[tuple[int, int, str, int]]:
    detector = NumberedHeadingDetector()
    found: list[tuple[int, int, str, int]] = []
    for index, line in enumerate(lines):
        if in_fence[index]:
            continue
        hit = detector.feed(line)
        if hit:
            found.append((index, hit[0], hit[1], 1))
    return found


def _units_from_headings(lines: list[str], headings: list[tuple[int, int, str, int]]) -> list[Unit]:
    units: list[Unit] = []
    stack: list[tuple[int, str]] = []
    boundaries = [h[0] for h in headings] + [len(lines)]
    preface = "\n".join(lines[: boundaries[0]]).strip()
    if preface:
        units.append(Unit(ref="", page=None, section_path=(), text=preface))
    for position, (start, level, title, _) in enumerate(headings):
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, title))
        text = "\n".join(lines[start : boundaries[position + 1]]).strip()
        path = tuple(t for _, t in stack)
        units.append(Unit(ref="", page=None, section_path=path, text=text))
    return [
        Unit(ref=f"s{number}", page=None, section_path=u.section_path, text=u.text)
        for number, u in enumerate(units, start=1)
    ]


def _units_from_blocks(lines: list[str], in_fence: list[bool]) -> list[Unit]:
    paragraphs: list[str] = []
    current: list[str] = []
    for index, line in enumerate(lines):
        if not in_fence[index] and not line.strip():
            if current:
                paragraphs.append("\n".join(current))
                current = []
        else:
            current.append(line)
    if current:
        paragraphs.append("\n".join(current))

    blocks: list[str] = []
    pending: list[str] = []
    size = 0
    for paragraph in paragraphs:
        pending.append(paragraph)
        size += len(paragraph)
        if size >= BLOCK_TARGET_CHARS:
            blocks.append("\n\n".join(pending))
            pending, size = [], 0
    if pending:
        blocks.append("\n\n".join(pending))
    return [
        Unit(ref=f"b{number}", page=None, section_path=(), text=block)
        for number, block in enumerate(blocks, start=1)
    ]


def _count_tables(lines: list[str], in_fence: list[bool]) -> int:
    count = 0
    for index in range(len(lines) - 1):
        if (
            not in_fence[index]
            and not in_fence[index + 1]
            and "|" in lines[index]
            and _TABLE_SEPARATOR.match(lines[index + 1].strip())
            and "|" in lines[index + 1]
        ):
            count += 1
    return count


def _count_images(lines: list[str], in_fence: list[bool]) -> int:
    return sum(
        len(_IMAGE.findall(line))
        for line, fenced in zip(lines, in_fence, strict=True)
        if not fenced
    )


def split_markdown(text: str, limits: ReaderLimits = DEFAULT_LIMITS) -> ReadResult:
    if len(text) > limits.max_chars:
        raise ReaderError("limit_exceeded", "max_chars")
    text = unicodedata.normalize("NFC", text.lstrip("﻿").replace("\r\n", "\n"))
    text = text.replace("\r", "\n")
    if not text.strip():
        raise ReaderError("empty_document")

    lines = text.split("\n")
    in_fence = _fence_states(lines)
    warnings: list[ReadWarning] = []

    headings = _find_headings(lines, in_fence)
    if not headings:
        numbered = _find_numbered_headings(lines, in_fence)
        headings = numbered if len(numbered) >= 2 else []

    if headings:
        units = _units_from_headings(lines, headings)
    else:
        units = _units_from_blocks(lines, in_fence)
        warnings.append(ReadWarning("no_headings"))

    if len(units) > limits.max_units:
        raise ReaderError("limit_exceeded", "max_units")

    tables = _count_tables(lines, in_fence)
    if tables:
        warnings.append(ReadWarning("tables", tables))
    images = _count_images(lines, in_fence)
    if images:
        warnings.append(ReadWarning("images_skipped", images))
    return ReadResult(units=tuple(units), warnings=tuple(warnings))
