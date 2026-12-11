"""Độ phủ văn bản: bộ đọc có giữ câu, bảng và khối code của đề nguồn (Markdown) không."""

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass

from pipelines.readers.types import Unit

_STRIP_CHARS = re.compile(r"[`*_#|>]")
_FENCE = re.compile(r"^\s{0,3}(`{3,}|~{3,})")
_TABLE_SEPARATOR = re.compile(r"^\s*\|?\s*:?-{3,}")
_LIST_MARKER = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+")
_SENTENCE_END = re.compile(r"[.!?;:](?:\s+|$)")
_CELL_SPLIT = re.compile(r"(?<!\\)\|")
_MAX_MISSING = 5
_MIN_WORDS = 3


def normalize_text(s: str) -> str:
    s = unicodedata.normalize("NFC", s)
    s = _STRIP_CHARS.sub("", s)
    return " ".join(s.split()).casefold()


@dataclass(frozen=True)
class _Parsed:
    prose_lines: list[str]
    tables: list[list[list[str]]]
    code_blocks: list[str]


def _parse(markdown: str) -> _Parsed:
    prose: list[str] = []
    tables: list[list[list[str]]] = []
    code_blocks: list[str] = []
    lines = markdown.replace("\r\n", "\n").lstrip("﻿").split("\n")
    fence: str | None = None
    code: list[str] = []
    table: list[list[str]] = []

    def flush_table() -> None:
        nonlocal table
        if table:
            tables.append(table)
            table = []

    for index, line in enumerate(lines):
        if fence is None:
            opened = _FENCE.match(line)
            if opened:
                flush_table()
                fence, code = opened.group(1), []
                continue
        else:
            stripped = line.strip()
            if len(stripped) >= len(fence) and set(stripped) == {fence[0]}:
                code_blocks.append("\n".join(code))
                fence = None
            else:
                code.append(line)
                prose.append(line)
            continue

        if _TABLE_SEPARATOR.match(line) and "|" in line:
            continue
        starts_table = (
            not table
            and "|" in line
            and index + 1 < len(lines)
            and _TABLE_SEPARATOR.match(lines[index + 1])
            and "|" in lines[index + 1]
        )
        if starts_table or (table and "|" in line):
            cells = [c.strip().replace("\\|", "|") for c in _CELL_SPLIT.split(line.strip())]
            if line.strip().startswith("|"):
                cells = cells[1:]
            if line.strip().endswith("|") and not line.strip().endswith("\\|"):
                cells = cells[:-1]
            table.append(cells)
        else:
            flush_table()
        prose.append(line)
    flush_table()
    return _Parsed(prose, tables, code_blocks)


def source_sentences(markdown: str) -> list[str]:
    sentences: list[str] = []
    fence: str | None = None
    for line in markdown.replace("\r\n", "\n").split("\n"):
        opened = _FENCE.match(line)
        if fence is None and opened:
            fence = opened.group(1)
            continue
        if fence is not None:
            stripped = line.strip()
            if len(stripped) >= len(fence) and set(stripped) == {fence[0]}:
                fence = None
                continue
        elif _TABLE_SEPARATOR.match(line) and "|" in line:
            continue
        line = _LIST_MARKER.sub("", line)
        start = 0
        for end in _SENTENCE_END.finditer(line):
            sentences.append(line[start : end.start()])
            start = end.end()
        sentences.append(line[start:])
    return [s.strip() for s in sentences if len(normalize_text(s).split()) >= _MIN_WORDS]


@dataclass(frozen=True)
class CoverageReport:
    sentences_total: int
    sentences_found: int
    tables_total: int
    tables_kept: int
    code_blocks_total: int
    code_blocks_kept: int
    missing: tuple[str, ...]

    @staticmethod
    def _rate(found: int, total: int) -> float:
        return found / total if total else 1.0

    @property
    def sentence_recall(self) -> float:
        return self._rate(self.sentences_found, self.sentences_total)

    @property
    def table_rate(self) -> float:
        return self._rate(self.tables_kept, self.tables_total)

    @property
    def code_rate(self) -> float:
        return self._rate(self.code_blocks_kept, self.code_blocks_total)


def _without_separator_rows(text: str) -> str:
    """Bỏ dòng phân cách bảng pipe (`|---|---|`): không phải nội dung của đề."""
    kept = [ln for ln in text.split("\n") if not (_TABLE_SEPARATOR.match(ln) and "|" in ln)]
    return "\n".join(kept)


def measure_coverage(source_markdown: str, units: Sequence[Unit]) -> CoverageReport:
    haystack = normalize_text(" ".join(_without_separator_rows(u.text) for u in units))
    sentences = source_sentences(source_markdown)
    parsed = _parse(source_markdown)

    missing = tuple(s for s in sentences if normalize_text(s) not in haystack)
    table_strings = [
        normalize_text(" ".join(" ".join(row) for row in table)) for table in parsed.tables
    ]
    code_strings = [normalize_text(block) for block in parsed.code_blocks]
    code_strings = [c for c in code_strings if c]
    return CoverageReport(
        sentences_total=len(sentences),
        sentences_found=len(sentences) - len(missing),
        tables_total=len(table_strings),
        tables_kept=sum(1 for t in table_strings if t in haystack),
        code_blocks_total=len(code_strings),
        code_blocks_kept=sum(1 for c in code_strings if c in haystack),
        missing=missing[:_MAX_MISSING],
    )
