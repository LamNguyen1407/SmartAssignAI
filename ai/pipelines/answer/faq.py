"""Khối FAQ của prompt (K20): giải đáp chính thức của giảng viên, đứng ngoài truy xuất."""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from pipelines.answer.prompt import fence_safe
from pipelines.kb.store import FaqUnit
from pipelines.kb.tokens import estimate_tokens

_PROMPT_TAGS = (
    "faq",
    "de_bai",
    "muc_luc",
    "lich_su_thay_doi",
    "doan_trich",
    "tom_tat_hoi_thoai",
)
_UNIT_HEAD = re.compile(r"^=== \[", re.MULTILINE)


@dataclass(frozen=True)
class FaqBlock:
    text: str
    included: tuple[FaqUnit, ...]
    omitted: int


EMPTY_FAQ = FaqBlock("", (), 0)


def _unit_text(unit: FaqUnit) -> str:
    """Chữ của FAQ là dữ liệu: không đóng, mở được khối nào và không dựng được đơn vị giả."""
    text = unit.page.text
    for tag in _PROMPT_TAGS:
        text = fence_safe(text, tag)
    text = _UNIT_HEAD.sub("== [", text)
    label = f"{unit.page.section_path[-1]} (áp dụng từ phiên bản {unit.document.version})"
    return f"=== [{unit.page.ref}] {label} ===\n{text}"


def _wrap(blocks: Sequence[str]) -> str:
    return "<faq>\n" + "\n\n".join(blocks) + "\n</faq>"


def render_faq_block(
    units: Sequence[FaqUnit], *, max_tokens: int, chars_per_token: float
) -> FaqBlock:
    """`units` xếp theo số thứ tự tăng dần; vượt ngân sách thì bỏ các mục cũ nhất."""
    blocks: list[str] = []
    for unit in reversed(units):
        longer = [_unit_text(unit), *blocks]
        if estimate_tokens(_wrap(longer), chars_per_token) > max_tokens:
            break
        blocks = longer
    if not blocks:
        return FaqBlock("", (), len(units))
    omitted = len(units) - len(blocks)
    return FaqBlock(_wrap(blocks), tuple(units[omitted:]), omitted)
