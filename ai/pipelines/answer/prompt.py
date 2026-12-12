"""Dựng prompt `full_context`: chỉ dẫn → đề → tóm tắt → lượt cũ → câu hỏi (spec dòng 341)."""

import re
from collections.abc import Sequence

from pipelines.answer.instructions import SYSTEM_INSTRUCTIONS_VI
from pipelines.answer.schemas import AnswerRequest
from pipelines.answer.scrub import scrub_pii
from pipelines.kb.store import KbDocument, KbPage
from pipelines.llm.types import ChatMessage, Prompt

TITLE_HINT_LINE = (
    "(Đây là câu hỏi đầu tiên của phiên: thêm dòng `title:` vào khối cuối "
    "với tiêu đề phiên tối đa 80 ký tự.)"
)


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


def build_answer_prompt(req: AnswerRequest, pages: Sequence[KbPage], doc: KbDocument) -> Prompt:
    units = "\n\n".join(
        f"=== [{p.ref}] {fence_safe(unit_label(p), 'de_bai')} ===\n{fence_safe(p.text, 'de_bai')}"
        for p in pages
    )
    system = f'{SYSTEM_INSTRUCTIONS_VI}\n<de_bai phien_ban="{doc.version}">\n{units}\n</de_bai>'
    if req.history_summary:
        summary = fence_safe(scrub_pii(req.history_summary), "tom_tat_hoi_thoai")
        system += f"\n<tom_tat_hoi_thoai>\n{summary}\n</tom_tat_hoi_thoai>"
    messages = [ChatMessage(turn.role, scrub_pii(turn.content)) for turn in req.history]
    question = scrub_pii(req.question)
    if not req.history:
        question = f"{question}\n\n{TITLE_HINT_LINE}"
    messages.append(ChatMessage("user", question))
    return Prompt(system=system, messages=tuple(messages))
