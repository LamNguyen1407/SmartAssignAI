"""Chọn chế độ trả lời theo kích thước đề (spec mục 9, ADR 003)."""

from typing import Literal

from pipelines.kb.store import KbDocument

Mode = Literal["full_context", "retrieval"]


def select_mode(doc: KbDocument, override: Mode | None, *, budget_tokens: int) -> Mode:
    if override is not None:
        return override
    return "full_context" if doc.spec_tokens <= budget_tokens else "retrieval"
