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
_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
# So mờ tốn thời gian theo tích độ dài hai phía; câu trích dài hơn thì phải đúng nguyên văn.
_MAX_FUZZY_QUOTE_CHARS = 300
# Khối trùng ngắn hơn là ngẫu nhiên, không cho biết câu trích nằm ở đâu.
_MIN_ALIGNED_CHARS = 3


def normalize_for_match(s: str) -> str:
    s = unicodedata.normalize("NFC", s).casefold()
    return _SPACES.sub(" ", _MARKUP.sub(" ", s)).strip()


def _is_verbatim(quote: str, text: str) -> bool:
    """Câu trích không được cắt đôi một con số: "ngày 25/1" không có trong "ngày 25/12"."""
    before = r"(?<!\d)(?<!\d[.,])" if quote[:1].isdecimal() else ""
    after = r"(?![.,]?\d)" if quote[-1:].isdecimal() else ""
    return re.search(before + re.escape(quote) + after, text) is not None


def _best_window(quote: str, text: str) -> tuple[float, int]:
    """Tỉ lệ giống cao nhất và chỗ bắt đầu của đoạn đạt tỉ lệ đó."""
    width = len(quote)
    if not quote or not text:
        return 0.0, 0
    stride = max(1, width // 20)
    best, best_start = 0.0, 0
    matcher = SequenceMatcher(None, autojunk=False)
    matcher.set_seq2(quote)
    last = max(len(text) - width, 0)
    for start in [*range(0, last, stride), last]:
        matcher.set_seq1(text[start : start + width])
        if matcher.real_quick_ratio() <= best or matcher.quick_ratio() <= best:
            continue
        ratio = matcher.ratio()
        if ratio > best:
            best, best_start = ratio, start
    return best, best_start


def _same_numbers(quote: str, text: str, near: int) -> bool:
    """Chỗ được trích (gần vị trí `near` của đề) có đúng các con số của câu trích, không thừa không thiếu."""
    slack = len(quote) // 8  # đoạn khớp nhất có thể lệch vài ký tự so với chỗ được trích
    offset = max(near - slack, 0)
    passage = text[offset : near + len(quote) + slack]
    blocks = [
        block
        for block in SequenceMatcher(None, passage, quote, autojunk=False).get_matching_blocks()
        if block.size >= _MIN_ALIGNED_CHARS
    ]
    if not blocks:
        return False
    first, last = blocks[0], blocks[-1]
    start = offset + first.a - first.b
    end = offset + last.a - last.b + len(quote)
    # Số nằm vắt qua mép được lấy trọn, nên câu trích cắt đôi một con số cũng bị loại.
    quoted = [m[0] for m in _NUMBER.finditer(text) if m.start() < end and m.end() > start]
    return quoted == _NUMBER.findall(quote)


def _is_quoted_from(quote: str, text: str, min_ratio: float) -> bool:
    """Lệch chữ một ít thì được; lệch con số thì không: sai một chữ số là sai hạn nộp hay thang điểm."""
    if _is_verbatim(quote, text):
        return True
    if len(quote) > _MAX_FUZZY_QUOTE_CHARS:
        return False
    ratio, start = _best_window(quote, text)
    return ratio >= min_ratio and _same_numbers(quote, text, start)


def _is_whole_answer(quote: str, answer: str) -> bool:
    """Câu đáp FAQ có thể chỉ là "Có": trích trọn nó là hợp lệ dù ngắn hay khác dấu cuối câu."""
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
        whole_faq_answer = source.ref.startswith("f") and _is_whole_answer(quote, text)
        if not whole_faq_answer and (
            len(quote) < min_quote_chars or not _is_quoted_from(quote, text, min_ratio)
        ):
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
