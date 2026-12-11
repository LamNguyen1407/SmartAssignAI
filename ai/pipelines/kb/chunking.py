"""Chia đơn vị đã đọc thành chunk để embedding (B9)."""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from pipelines.readers import Unit
from pipelines.readers.markdown import _fence_states


@dataclass(frozen=True)
class ChunkContext:
    course_name: str
    assignment_title: str
    version: int


@dataclass(frozen=True)
class ChunkDraft:
    ref: str
    page: int | None
    section_path: tuple[str, ...]
    text: str
    context_note: str


def section_label(unit: Unit) -> str:
    if unit.section_path:
        return " > ".join(unit.section_path)
    if unit.page is not None:
        return f"trang {unit.page}"
    digits = re.sub(r"\D", "", unit.ref)
    return f"đoạn {digits}" if digits else unit.ref


def _blocks(text: str) -> list[str]:
    """Tách theo dòng trống ngoài khối code; khối code luôn nguyên vẹn."""
    lines = text.split("\n")
    in_fence = _fence_states(lines)
    blocks: list[list[str]] = [[]]
    for i, line in enumerate(lines):
        if not line.strip() and not in_fence[i]:
            blocks.append([])
        else:
            blocks[-1].append(line)
    return ["\n".join(b) for b in blocks if b]


def _pack(text: str, max_chars: int) -> list[str]:
    if len(text) <= max_chars:
        return [text]
    packed: list[str] = []
    current = ""
    for block in _blocks(text):
        if current and len(current) + 2 + len(block) <= max_chars:
            current += "\n\n" + block
        else:
            if current:
                packed.append(current)
            current = block
    if current:
        packed.append(current)
    return packed


def build_chunks(units: Sequence[Unit], ctx: ChunkContext, max_chars: int) -> list[ChunkDraft]:
    drafts: list[ChunkDraft] = []
    for unit in units:
        note = (
            f"{ctx.course_name} · {ctx.assignment_title} · phiên bản {ctx.version}"
            f" · {section_label(unit)}"
        )
        for text in _pack(unit.text, max_chars):
            drafts.append(ChunkDraft(unit.ref, unit.page, unit.section_path, text, note))
    return drafts
