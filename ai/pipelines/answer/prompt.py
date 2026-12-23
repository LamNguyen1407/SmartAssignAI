"""Dựng prompt của hai chế độ, phần ít đổi đứng trước (spec mục 9 "Bố cục prompt").

- `full_context`: chỉ dẫn → đề → FAQ → tóm tắt → lượt cũ → câu hỏi.
- `retrieval`: chỉ dẫn → mục lục → change log → FAQ → tóm tắt → lượt cũ → đoạn trích → câu hỏi.
"""

import re
from collections import Counter
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, replace

from pipelines.answer.instructions import (
    FAQ_INSTRUCTIONS_VI,
    RETRIEVAL_SCOPE_VI,
    SYSTEM_INSTRUCTIONS_VI,
)
from pipelines.answer.schemas import AnswerRequest
from pipelines.answer.scrub import scrub_pii
from pipelines.kb.store import KbDocument, KbPage
from pipelines.llm.types import ChatMessage, Prompt
from pipelines.readers.headings import marked_headings, section_no

TITLE_HINT_LINE = (
    "(Đây là câu hỏi đầu tiên của phiên: thêm dòng `title:` vào khối cuối "
    "với tiêu đề phiên tối đa 80 ký tự.)"
)
CHANGE_LOG_TITLES = (
    "lịch sử thay đổi",
    "nhật ký thay đổi",
    "change log",
    "changelog",
    "revision history",
)
CHANGE_LOG_CUT_VI = "(Phần cũ hơn của lịch sử thay đổi đã được lược bớt.)"
_PAGE_NUMBER = re.compile(
    r"\b(?:trang|page)\s+\d+(?:\s*/\s*\d+)?|^\W*\d+(?:\s*/\s*\d+)?\W*$", re.IGNORECASE
)
_RETRIEVAL_TAGS = ("doan_trich", "muc_luc", "lich_su_thay_doi", "faq")


def unit_label(page: KbPage) -> str:
    if page.ref.startswith("b"):
        return f"đoạn {page.ref[1:]}"
    if page.page is not None:
        label = f"trang {page.page}"
        return f"{label} · {page.section_path[-1]}" if page.section_path else label
    return " > ".join(page.section_path) or page.ref


def fence_safe(text: str, tag: str) -> str:
    """Vô hiệu thẻ mở và thẻ đóng `tag` trong dữ liệu (mọi kiểu hoa thường, có khoảng trắng)."""
    return re.sub(rf"<(?=\s*/?\s*{re.escape(tag)})", r"<\\", text, flags=re.IGNORECASE)


def _summary_block(req: AnswerRequest) -> str:
    if not req.history_summary:
        return ""
    summary = fence_safe(scrub_pii(req.history_summary), "tom_tat_hoi_thoai")
    return f"\n<tom_tat_hoi_thoai>\n{summary}\n</tom_tat_hoi_thoai>"


def _history_messages(req: AnswerRequest) -> list[ChatMessage]:
    return [ChatMessage(turn.role, scrub_pii(turn.content)) for turn in req.history]


def _question_text(req: AnswerRequest) -> str:
    question = scrub_pii(req.question)
    return question if req.history else f"{question}\n\n{TITLE_HINT_LINE}"


def build_answer_prompt(
    req: AnswerRequest, pages: Sequence[KbPage], doc: KbDocument, *, faq_text: str = ""
) -> Prompt:
    """`faq_text` là khối đã rào của `faq.py`; rỗng thì prompt không nhắc gì tới FAQ."""
    units = "\n\n".join(
        f"=== [{p.ref}] {fence_safe(unit_label(p), 'de_bai')} ===\n{fence_safe(p.text, 'de_bai')}"
        for p in pages
    )
    rules = (
        f"{SYSTEM_INSTRUCTIONS_VI}\n{FAQ_INSTRUCTIONS_VI}" if faq_text else SYSTEM_INSTRUCTIONS_VI
    )
    spec = f'<de_bai phien_ban="{doc.version}">\n{fence_safe(units, "faq")}\n</de_bai>'
    system = f"{rules}\n{spec}" + (f"\n{faq_text}" if faq_text else "")
    messages = [*_history_messages(req), ChatMessage("user", _question_text(req))]
    return Prompt(
        system=system + fence_safe(_summary_block(req), "faq"),
        messages=tuple(replace(m, content=fence_safe(m.content, "faq")) for m in messages),
    )


def _retrieval_safe(text: str) -> str:
    for tag in _RETRIEVAL_TAGS:
        text = fence_safe(text, tag)
    return text


def _is_change_log_title(title: str) -> bool:
    folded = title.casefold()
    return any(known in folded for known in CHANGE_LOG_TITLES)


def _titles(page: KbPage) -> list[str]:
    """Tiêu đề của đơn vị; đơn vị PDF là một trang nên có thể chứa thêm mục bắt đầu giữa trang."""
    titles = list(page.section_path[-1:])
    if page.page is not None:
        titles += [t for t in marked_headings(page.text) if t not in titles]
    return titles


def _change_log_path(page: KbPage, document_title: str | None) -> tuple[str, ...] | None:
    """Đường dẫn tới mục change log chứa đơn vị; tiêu đề của cả tài liệu không tính là mục."""
    for depth, title in enumerate(page.section_path, start=1):
        if _is_change_log_title(title) and title != document_title:
            return page.section_path[:depth]
    return None


def _change_log_parts(pages: Sequence[KbPage]) -> Iterator[tuple[tuple[str, ...], KbPage]]:
    """Từng phần thuộc một mục change log, kèm đường dẫn của mục đó.

    Đơn vị PDF là một trang: mục có thể bắt đầu, kết thúc giữa trang hoặc tràn sang trang sau, nên
    lần theo các dòng tiêu đề trong văn bản và chỉ giữ những dòng thuộc mục.
    """
    roots = {p.section_path[:1] for p in pages}
    document_title = pages[0].section_path[0] if len(pages) > 1 and _single(roots) else None
    headers = _running_headers(pages)
    log: str | None = None
    for page in pages:
        if page.page is None:
            path = _change_log_path(page, document_title)
            if path is not None:
                yield path, page
            continue
        lines: dict[str, list[str]] = {}
        carried = log
        for line in page.text.split("\n"):
            for title in marked_headings(line):
                if log is not None and _is_subsection(title, log):
                    continue
                log = title if _is_change_log_title(title) else None
            if log is not None:
                lines.setdefault(log, []).append(line)
        for title, kept in lines.items():
            # mục kết thúc ở cuối trang trước: phần trên tiêu đề đầu trang này không thuộc mục
            if title == carried and all(_is_page_furniture(x, headers) for x in kept):
                continue
            yield (title,), replace(page, text="\n".join(kept))


def _header_key(line: str) -> str:
    """Bỏ số trang để `Trang 3` và `Trang 4` là một; số khác (`bản 3`) giữ nguyên."""
    return _PAGE_NUMBER.sub("#", line.strip())


def _running_headers(pages: Sequence[KbPage]) -> set[str]:
    """Dòng lặp lại trong ba dòng có chữ đầu tiên của ít nhất nửa số trang PDF."""
    counts: Counter[str] = Counter()
    numbered = [page for page in pages if page.page is not None]
    for page in numbered:
        top = [line for line in page.text.split("\n") if line.strip()][:3]
        counts.update({_header_key(line) for line in top})
    return {key for key, n in counts.items() if n >= 2 and n * 2 >= len(numbered)}


def _is_page_furniture(line: str, headers: set[str]) -> bool:
    return not line.strip() or _header_key(line) in headers


def _single(roots: set[tuple[str, ...]]) -> bool:
    return len(roots) == 1 and roots != {()}


def _is_subsection(title: str, parent: str) -> bool:
    return (section_no([title]) or "").startswith(f"{section_no([parent])}.")


def find_change_log(pages: Sequence[KbPage]) -> list[KbPage]:
    """Các đơn vị của change log (mục cuối nếu nhiều mục khớp); `text` chỉ là phần thuộc mục đó."""
    parts = list(_change_log_parts(pages))
    return [page for path, page in parts if path == parts[-1][0]]


def _unit_head(page: KbPage) -> str:
    return f"=== [{page.ref}] {_retrieval_safe(unit_label(page))} ===\n"


def _unit_blocks(units: Sequence[KbPage]) -> str:
    return "\n\n".join(_unit_head(p) + _retrieval_safe(p.text) for p in units)


def _keep_end(units: Sequence[KbPage], max_chars: int) -> tuple[list[KbPage], bool]:
    """Giữ phần cuối (bản mới nhất của log ghi từ cũ tới mới), cắt ở đầu dòng; kèm cờ đã cắt.

    `max_chars` tính cả dòng tên của từng đơn vị và dòng trống ngăn cách.
    """
    kept: list[KbPage] = []
    left = max_chars
    for unit in reversed(units):
        left -= len(_unit_head(unit)) + (2 if kept else 0)
        if left <= 0:
            return kept[::-1], True
        if len(unit.text) > left:
            tail = unit.text[len(unit.text) - left :]
            for separator in ("\n", " "):
                rest = tail.partition(separator)[2]
                if rest.strip():
                    kept.append(replace(unit, text=rest))
                    break
            return kept[::-1], True
        kept.append(unit)
        left -= len(unit.text)
    return kept[::-1], False


def outline_block(pages: Sequence[KbPage]) -> str:
    def line(page: KbPage) -> str:
        more = _titles(page)[1:] if page.section_path else _titles(page)
        return f"[{page.ref}] {_retrieval_safe('; '.join([unit_label(page), *more]))}\n"

    return f"<muc_luc>\n{''.join(map(line, pages))}</muc_luc>"


@dataclass(frozen=True)
class RetrievalPrompt:
    prompt: Prompt
    allowed_pages: tuple[KbPage, ...]
    unit_refs: tuple[str, ...]


def build_retrieval_prompt(
    req: AnswerRequest,
    passages: Sequence[KbPage],
    all_pages: Sequence[KbPage],
    *,
    change_log_max_tokens: int,
    chars_per_token: float,
    faq_text: str = "",
) -> RetrievalPrompt:
    """`allowed_pages`: đúng phần văn bản model được thấy; trích dẫn chỉ đối chiếu với phần đó."""

    rules = f"{SYSTEM_INSTRUCTIONS_VI}\n{RETRIEVAL_SCOPE_VI}"
    if faq_text:
        rules += f"\n{FAQ_INSTRUCTIONS_VI}"
    system = f"{rules}\n{outline_block(all_pages)}"
    allowed = {p.ref: p for p in passages}
    change_log, cut = _keep_end(
        find_change_log(all_pages), int(change_log_max_tokens * chars_per_token)
    )
    if change_log:
        note = f"{CHANGE_LOG_CUT_VI}\n" if cut else ""
        system += f"\n<lich_su_thay_doi>\n{note}{_unit_blocks(change_log)}\n</lich_su_thay_doi>"
        for page in change_log:
            allowed.setdefault(page.ref, page)
    if faq_text:
        system += f"\n{faq_text}"
    # chữ của hội thoại đi cùng tin nhắn với đoạn trích: không được dựng khối giả
    question = _retrieval_safe(_question_text(req))
    last = f"<doan_trich>\n{_unit_blocks(passages)}\n</doan_trich>\n\n{question}"
    history = [replace(m, content=_retrieval_safe(m.content)) for m in _history_messages(req)]
    return RetrievalPrompt(
        prompt=Prompt(
            system=system + _retrieval_safe(_summary_block(req)),
            messages=(*history, ChatMessage("user", last)),
        ),
        allowed_pages=tuple(allowed.values()),
        unit_refs=tuple(allowed),
    )
