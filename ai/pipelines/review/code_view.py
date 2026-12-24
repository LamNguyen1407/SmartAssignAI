"""Bài nộp trong prompt của S5: đánh số dòng, ẩn dòng có danh tính, vùng phân cách."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from pipelines.answer.scrub import scrub_pii

REDACTED_LINE_VI = "[đã ẩn]"
_CUT_VI = "… (đã cắt)"
_TAG = re.compile(r"<(?=\s*/?\s*(?:bai_lam|tep))", re.IGNORECASE)
# một dòng dài vô hạn chiếm hết ngân sách prompt, và regex của `scrub_pii` chạy O(n²) trên nó
_MAX_LINE_CHARS = 300


@dataclass(frozen=True)
class NumberedCode:
    """`valid_refs`: các dòng model được trích, là dòng có thật, đã đưa vào và không bị ẩn."""

    text: str
    valid_refs: frozenset[tuple[str, int]]
    truncated: bool
    line_count: int


def number_code(
    files: Mapping[str, str],
    redacted_lines: Mapping[str, Sequence[int]],
    *,
    max_lines: int,
    nonce: str,
) -> NumberedCode:
    out: list[str] = []
    refs: set[tuple[str, int]] = set()
    count = 0
    truncated = False
    for name in sorted(files):
        lines = _split_lines(files[name])
        shown = lines[: max_lines - count]
        hidden = set(redacted_lines.get(name, ()))
        out.append(f'<tep ten="{name}">')
        for number, line in enumerate(shown, start=1):
            if number in hidden:
                content = REDACTED_LINE_VI
            else:
                content = _safe_line(line)
                truncated = truncated or len(line) > _MAX_LINE_CHARS
                refs.add((name, number))
            out.append(f"{number:>4}| {content}")
        count += len(shown)
        cut = len(shown) < len(lines)
        if cut:
            out.append(_CUT_VI)
        out.append("</tep>")
        if cut:
            truncated = True
            break
    body = "\n".join(out)
    return NumberedCode(
        text=f"<bai_lam_{nonce}>\n{body}\n</bai_lam_{nonce}>",
        valid_refs=frozenset(refs),
        truncated=truncated,
        line_count=count,
    )


def _split_lines(source: str) -> list[str]:
    """Không dùng `splitlines()`: số dòng phải khớp trình biên dịch và `redactedLines` của NestJS."""
    lines = [line.removesuffix("\r") for line in source.split("\n")]
    if lines[-1] == "":
        lines.pop()  # ký tự xuống dòng cuối file không mở thêm một dòng
    return lines


def _safe_line(line: str) -> str:
    cut = line[:_MAX_LINE_CHARS] + (_CUT_VI if len(line) > _MAX_LINE_CHARS else "")
    return _TAG.sub("‹", scrub_pii(cut))
