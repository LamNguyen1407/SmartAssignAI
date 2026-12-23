"""Gợi ý chuẩn đầu ra từ mục "Chuẩn đầu ra" của chính đề, không gọi LLM (D13 của M5)."""

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass

from pipelines.readers import Unit
from runner.models import check_outcome_code

MAX_DESCRIPTION_CHARS = 1000

_SECTION = re.compile(r"chuẩn đầu ra|learning outcomes?", re.IGNORECASE)
_MARKED_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+\S")
_NUMBERED_HEADING = re.compile(r"^\s{0,3}\d{1,2}(?:\.\d{1,2}){0,3}\.?\s+\S.*[^\s.,;]\s*$")
# pypdf trả dấu đầu dòng của font ký hiệu thành U+007F
_BULLETS = " \t-*+•\x7f"
_CODED_LINE = re.compile(r"([\w.-]{1,20})[.:]\s+(\S.*)")


@dataclass(frozen=True)
class OutcomeSuggestion:
    code: str
    description: str


def suggest_outcomes(units: Sequence[Unit], *, max_items: int = 20) -> list[OutcomeSuggestion]:
    found: dict[str, OutcomeSuggestion] = {}
    in_section = False
    for unit in units:
        if unit.section_path:
            in_section = _names_outcomes(_nfc(unit.section_path[-1]))
        for line in _nfc(unit.text).split("\n"):
            # một trang PDF có thể chứa nhiều mục nên vẫn phải theo từng dòng tiêu đề
            if _is_heading(line, has_sections=bool(unit.section_path)):
                in_section = _names_outcomes(line)
            elif in_section and (suggestion := _parse_line(line)):
                found.setdefault(suggestion.code, suggestion)
    return list(found.values())[:max_items]


def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def _names_outcomes(heading: str) -> bool:
    return _SECTION.search(heading) is not None


def _is_heading(line: str, *, has_sections: bool) -> bool:
    if _MARKED_HEADING.match(line):
        return True
    # bộ đọc đã tách mục theo tiêu đề thì dòng đánh số còn lại chỉ là danh sách
    return not has_sections and _NUMBERED_HEADING.match(line) is not None


def _parse_line(line: str) -> OutcomeSuggestion | None:
    match = _CODED_LINE.match(line.replace("**", "").lstrip(_BULLETS))
    if match is None:
        return None
    code, description = match.groups()
    # "1. Đọc tệp" là mục danh sách, không phải mã
    if not (any(c.isdigit() for c in code) and any(c.isalpha() for c in code)):
        return None
    try:
        check_outcome_code(code)
    except ValueError:
        return None
    return OutcomeSuggestion(code, description.strip()[:MAX_DESCRIPTION_CHARS].rstrip())
