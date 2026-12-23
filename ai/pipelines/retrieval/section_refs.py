"""Khớp thẳng định danh mục nêu trong câu hỏi ("mục 3.2", "nhiệm vụ 2", "ví dụ 1") (M2a-6)."""

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from pipelines.kb.store import KbPage
from pipelines.readers.headings import marked_headings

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


def _title_pattern(mention: SectionMention) -> re.Pattern[str]:
    number = re.escape(mention.number)
    if mention.kind == "section":
        return re.compile(rf"\s*{number}(?!\w|\.\d)")
    words = "nhiệm vụ|task" if mention.kind == "task" else "ví dụ|example"
    return re.compile(rf".*(?<!\w)(?:{words})\s+{number}(?!\d)")


def _names(mention: SectionMention, page: KbPage, path: Sequence[str]) -> bool:
    """`section_path` của trang PDF chỉ là mục ở đầu trang; mục khác nằm ở dòng tiêu đề."""
    if mention.kind == "section" and page.section_no == mention.number:
        return True
    titles = [*path, *(marked_headings(page.text) if page.page is not None else ())]
    pattern = _title_pattern(mention)
    return any(pattern.match(_normalise(title)) for title in titles)


def _example_pages(mention: SectionMention, pages: Sequence[KbPage]) -> list[KbPage]:
    in_heading = [p for p in pages if _names(mention, p, p.section_path[-1:])]
    if in_heading:
        return in_heading
    body = re.compile(rf"(?<!\w)(?:ví dụ|example)\s+{re.escape(mention.number)}(?!\.?\d)")
    return [p for p in pages if body.search(_normalise(p.text))]


def match_mentions(
    mentions: Sequence[SectionMention], pages: Sequence[KbPage], *, max_refs: int = 3
) -> list[str]:
    """Thứ tự: đơn vị đầu của mỗi mục đã nêu, các trang nối tiếp của chúng, rồi ví dụ.

    Nhãn ví dụ lặp ở nhiều mục nên chỉ tính trong mục đã nêu.
    """
    named = [m for m in mentions if m.kind != "example"]
    examples = [m for m in mentions if m.kind == "example"]
    per_mention = [[p.ref for p in pages if _names(m, p, p.section_path[-1:])] for m in named]
    first_refs = {refs[0] for refs in per_mention if refs}
    named_refs = {ref for refs in per_mention for ref in refs}
    scope = pages
    if named:
        scope = [p for p in pages if any(_names(m, p, p.section_path) for m in named)]
    example_refs = {p.ref for m in examples for p in _example_pages(m, scope)}
    ordered = [
        p.ref for group in (first_refs, named_refs, example_refs) for p in pages if p.ref in group
    ]
    return list(dict.fromkeys(ordered))[:max_refs]
