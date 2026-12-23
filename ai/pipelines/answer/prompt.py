"""Dựng prompt của hai chế độ, phần ít đổi đứng trước (spec mục 9 "Bố cục prompt").

- `full_context`: chỉ dẫn → đề → tóm tắt → lượt cũ → câu hỏi.
- `retrieval`: chỉ dẫn → mục lục → change log → tóm tắt → lượt cũ → đoạn trích → câu hỏi.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from pipelines.answer.instructions import RETRIEVAL_SCOPE_VI, SYSTEM_INSTRUCTIONS_VI
from pipelines.answer.schemas import AnswerRequest
from pipelines.answer.scrub import scrub_pii
from pipelines.kb.store import KbDocument, KbPage
from pipelines.llm.types import ChatMessage, Prompt
from pipelines.readers.headings import marked_headings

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
_RETRIEVAL_TAGS = ("doan_trich", "muc_luc", "lich_su_thay_doi")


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


def build_answer_prompt(req: AnswerRequest, pages: Sequence[KbPage], doc: KbDocument) -> Prompt:
    units = "\n\n".join(
        f"=== [{p.ref}] {fence_safe(unit_label(p), 'de_bai')} ===\n{fence_safe(p.text, 'de_bai')}"
        for p in pages
    )
    system = f'{SYSTEM_INSTRUCTIONS_VI}\n<de_bai phien_ban="{doc.version}">\n{units}\n</de_bai>'
    messages = [*_history_messages(req), ChatMessage("user", _question_text(req))]
    return Prompt(system=system + _summary_block(req), messages=tuple(messages))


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


def _change_log_heading(page: KbPage) -> str | None:
    return next((title for title in _titles(page) if _is_change_log_title(title)), None)


def find_change_log(pages: Sequence[KbPage]) -> KbPage | None:
    return next((p for p in reversed(pages) if _change_log_heading(p) is not None), None)


def _change_log_text(page: KbPage, max_chars: int) -> str:
    heading = _change_log_heading(page)
    start = page.text.find(f"# {heading}") if page.page is not None else 0
    return page.text[max(start, 0) :][:max_chars]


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
) -> RetrievalPrompt:
    """`allowed_pages`: đúng những đơn vị model được thấy, cũng là những đơn vị được trích dẫn."""

    def unit(page: KbPage, text: str) -> str:
        return f"=== [{page.ref}] {_retrieval_safe(unit_label(page))} ===\n{_retrieval_safe(text)}"

    system = f"{SYSTEM_INSTRUCTIONS_VI}\n{RETRIEVAL_SCOPE_VI}\n{outline_block(all_pages)}"
    allowed = {p.ref: p for p in passages}
    change_log = find_change_log(all_pages)
    if change_log is not None:
        text = _change_log_text(change_log, int(change_log_max_tokens * chars_per_token))
        system += f"\n<lich_su_thay_doi>\n{unit(change_log, text)}\n</lich_su_thay_doi>"
        allowed.setdefault(change_log.ref, change_log)
    body = "\n\n".join(unit(p, p.text) for p in passages)
    last = f"<doan_trich>\n{body}\n</doan_trich>\n\n{_question_text(req)}"
    return RetrievalPrompt(
        prompt=Prompt(
            system=system + _summary_block(req),
            messages=(*_history_messages(req), ChatMessage("user", last)),
        ),
        allowed_pages=tuple(allowed.values()),
        unit_refs=tuple(allowed),
    )
