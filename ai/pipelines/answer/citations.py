"""Kiểm chứng trích dẫn tất định (C5): câu trích phải có thật trong đúng trang model ghi."""

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher

from pipelines.answer.final_block import SourceLine
from pipelines.answer.schemas import MODEL_STATUSES, Citation
from pipelines.kb.store import FaqUnit, KbDocument, KbPage, faq_answer_text

_MARKUP = re.compile(r"[`*_#|>\"“”]")
_SPACES = re.compile(r"\s+")


def normalize_for_match(s: str) -> str:
    s = unicodedata.normalize("NFC", s).casefold()
    return _SPACES.sub(" ", _MARKUP.sub(" ", s)).strip()


def _score_normalized(quote: str, text: str) -> float:
    if quote in text:
        return 1.0
    width = len(quote)
    if not quote or not text:
        return 0.0
    stride = max(1, width // 20)
    best = 0.0
    matcher = SequenceMatcher(None, autojunk=False)
    matcher.set_seq2(quote)
    last = max(len(text) - width, 0)
    for start in [*range(0, last, stride), last]:
        matcher.set_seq1(text[start : start + width])
        if matcher.real_quick_ratio() <= best or matcher.quick_ratio() <= best:
            continue
        best = max(best, matcher.ratio())
    return best


def match_score(quote: str, text: str) -> float:
    return _score_normalized(normalize_for_match(quote), normalize_for_match(text))


def _is_whole_answer(quote: str, answer: str) -> bool:
    """Câu đáp FAQ có thể chỉ là "Có.": trích trọn nó là hợp lệ dù ngắn hơn ngưỡng."""
    bare = quote.rstrip(" .!")
    return bool(bare) and bare == answer.rstrip(" .!")


@dataclass(frozen=True)
class CitationCheck:
    kept: tuple[Citation, ...]
    dropped: int


def _section(page: KbPage) -> str:
    if page.ref.startswith("b"):
        return f"đoạn {page.ref[1:]}"
    return page.section_path[-1] if page.section_path else ""


def verify_citations(
    sources: Sequence[SourceLine],
    pages: Sequence[KbPage],
    doc: KbDocument,
    *,
    min_ratio: float,
    min_quote_chars: int = 8,
    max_citations: int = 5,
    faq_units: Sequence[FaqUnit] = (),
) -> CitationCheck:
    """`ref` của FAQ chỉ đối chiếu với phần đáp: câu hỏi là chữ của sinh viên (K20)."""
    by_ref = {
        page.ref: (page, doc, normalize_for_match(page.text))
        for page in pages
        if not page.ref.startswith("f")
    }
    for unit in faq_units:
        answer = normalize_for_match(faq_answer_text(unit.page.text))
        by_ref[unit.page.ref] = (unit.page, unit.document, answer)
    kept: list[Citation] = []
    seen: set[tuple[str, str]] = set()
    dropped = 0
    for source in sources:
        quote = normalize_for_match(source.quote)
        found = by_ref.get(source.ref)
        if found is None:
            dropped += 1
            continue
        page, source_doc, text = found
        if len(quote) < min_quote_chars and not (
            source.ref.startswith("f") and _is_whole_answer(quote, text)
        ):
            dropped += 1
            continue
        if _score_normalized(quote, text) < min_ratio:
            dropped += 1
            continue
        key = (source.ref, quote)
        if key in seen or len(kept) >= max_citations:
            continue
        seen.add(key)
        kept.append(
            Citation(
                document_id=source_doc.document_id,
                version=source_doc.version,
                ref=source.ref,
                page=page.page,
                section=_section(page),
                section_no=page.section_no,
                quote=source.quote,
                kind="faq" if source.ref.startswith("f") else "spec",
            )
        )
    return CitationCheck(kept=tuple(kept), dropped=dropped)


def resolve_status(raw: str | None, kept_count: int) -> str:
    status = raw if raw in MODEL_STATUSES else "answered"
    if status == "answered" and kept_count == 0:
        return "low_confidence"
    return status
