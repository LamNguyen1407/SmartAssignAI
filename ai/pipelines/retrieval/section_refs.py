"""Khớp thẳng định danh mục nêu trong câu hỏi ("mục 3.2", "nhiệm vụ 2", "ví dụ 1") (M2a-6)."""

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from pipelines.kb.store import KbPage

MentionKind = Literal["section", "task", "example"]

_KIND_OF_WORD: dict[str, MentionKind] = {
    **dict.fromkeys(("mục", "muc", "phần", "phan", "section"), "section"),
    **dict.fromkeys(("nhiệm vụ", "nhiem vu", "task"), "task"),
    **dict.fromkeys(("ví dụ", "vi du", "example"), "example"),
}
_MENTION = re.compile(
    rf"(?<!\w)({'|'.join(w.replace(' ', r'\s+') for w in _KIND_OF_WORD)})"
    r"\s+(\d+(?:\.\d+)*)(?!\.?\d)"
)
_LEADING_NUMBER = re.compile(r"\s*(\d+(?:\.\d+)*)")


@dataclass(frozen=True)
class SectionMention:
    kind: MentionKind
    number: str


def _normalise(text: str) -> str:
    return unicodedata.normalize("NFC", text).casefold()


def extract_mentions(question: str) -> list[SectionMention]:
    mentions = [
        SectionMention(_KIND_OF_WORD[" ".join(word.split())], number)
        for word, number in _MENTION.findall(_normalise(question))
    ]
    return list(dict.fromkeys(mentions))


def _heading(page: KbPage) -> str:
    return _normalise(page.section_path[-1]) if page.section_path else ""


def _section_number(page: KbPage) -> str | None:
    if page.section_no is not None:
        return page.section_no
    match = _LEADING_NUMBER.match(_heading(page))
    return match.group(1) if match else None


def _matching_refs(mention: SectionMention, pages: Sequence[KbPage]) -> set[str]:
    number = re.escape(mention.number)
    if mention.kind == "section":
        return {p.ref for p in pages if _section_number(p) == mention.number}
    if mention.kind == "task":
        title = re.compile(rf"(?<!\w)(?:nhiệm vụ|task)\s+{number}(?!\d)")
        return {p.ref for p in pages if title.search(_heading(p))}
    title = re.compile(rf"(?<!\w)(?:ví dụ|example)\s+{number}(?!\d)")
    in_heading = {p.ref for p in pages if title.search(_heading(p))}
    if in_heading:
        return in_heading
    body = re.compile(rf"(?<!\w)(?:ví dụ|example)\s+{number}(?!\.?\d)")
    return {p.ref for p in pages if body.search(_normalise(p.text))}


def match_mentions(
    mentions: Sequence[SectionMention], pages: Sequence[KbPage], *, max_refs: int = 3
) -> list[str]:
    matched: set[str] = set()
    for mention in mentions:
        matched |= _matching_refs(mention, pages)
    in_order = dict.fromkeys(p.ref for p in pages if p.ref in matched)
    return list(in_order)[:max_refs]
