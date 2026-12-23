"""Mở rộng chunk trúng ra trọn đơn vị của đề trong một ngân sách token (M2a-7)."""

from collections.abc import Sequence

from pipelines.kb.store import KbPage
from pipelines.kb.tokens import estimate_tokens
from pipelines.readers.headings import marked_headings


def expand_units(
    refs: Sequence[str],
    pages: Sequence[KbPage],
    *,
    budget_tokens: int,
    chars_per_token: float,
) -> list[KbPage]:
    """Giữ thứ tự hạng; đơn vị đầu luôn vào, dừng ở đơn vị đầu tiên không vừa ngân sách."""
    position = {p.ref: i for i, p in enumerate(pages)}
    candidates: dict[str, KbPage] = {}
    for ref in refs:
        if ref not in position:
            continue
        i = position[ref]
        page = pages[i]
        candidates.setdefault(ref, page)
        # PDF định vị theo trang: mục có thể tràn sang trang kế tiếp
        if page.page is not None and i + 1 < len(pages):
            following = pages[i + 1]
            last_section = marked_headings(page.text)[-1:] or list(page.section_path[-1:])
            if list(following.section_path[-1:]) == last_section:
                candidates.setdefault(following.ref, following)

    units: list[KbPage] = []
    used = 0
    for unit in candidates.values():
        used += estimate_tokens(unit.text, chars_per_token)
        if units and used > budget_tokens:
            break
        units.append(unit)
    return units
