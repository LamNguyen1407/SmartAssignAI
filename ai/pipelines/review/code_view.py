"""Bài nộp trong prompt của S5: đánh số dòng, ẩn dòng có danh tính, vùng phân cách."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from pipelines.answer.scrub import scrub_pii

REDACTED_LINE_VI = "[đã ẩn]"
_CUT_VI = "… (đã cắt)"
_TAG = re.compile(r"<(?=\s*/?\s*(?:bai_lam|tep))", re.IGNORECASE)
# mọi ký tự điều khiển trừ tab: `\r` hay U+2028 có thể đọc như mở một dòng không có số
_CONTROL = re.compile(r"[\x00-\x08\x0a-\x1f\x7f-\x9f\u2028\u2029]")
# dòng trống hay chỉ có `}` có ở khắp nơi, trích nó không chứng minh được gì
_HAS_CONTENT = re.compile(r"\w")
# một dòng dài vô hạn chiếm hết ngân sách prompt, và regex của `scrub_pii` chạy O(n²) trên nó
_MAX_LINE_CHARS = 300
# đọc dư qua chỗ cắt để `scrub_pii` thấy trọn email hay mã số nằm vắt qua đó
_SCRUB_MARGIN_CHARS = 300


@dataclass(frozen=True)
class NumberedCode:
    """`citable`: chữ của các dòng model được trích, đúng như trong prompt.

    Đó là dòng có thật, đã đưa vào, không bị ẩn và có nội dung. `line_count` là số dòng đã đưa vào,
    `whole_lines` là số dòng trong đó đọc được trọn: không bị ẩn, không bị cắt vì quá dài.
    `total_lines` là số dòng của cả bài.
    """

    text: str
    citable: Mapping[tuple[str, int], str]
    truncated: bool
    line_count: int
    whole_lines: int
    total_lines: int

    @property
    def valid_refs(self) -> frozenset[tuple[str, int]]:
        return frozenset(self.citable)


def number_code(
    files: Mapping[str, str],
    redacted_lines: Mapping[str, Sequence[int]],
    *,
    max_lines: int,
    nonce: str,
) -> NumberedCode:
    out: list[str] = []
    citable: dict[tuple[str, int], str] = {}
    count = 0
    cut_lines = 0
    hidden_lines = 0
    truncated = False
    sources = {name: _split_lines(files[name]) for name in sorted(files)}
    for name, lines in sources.items():
        shown = lines[: max_lines - count]
        hidden = set(redacted_lines.get(name, ()))
        out.append(f'<tep ten="{name}">')
        for number, line in enumerate(shown, start=1):
            if number in hidden:
                content = REDACTED_LINE_VI
                hidden_lines += 1
            else:
                content = _safe_line(line)
                cut_lines += len(line) > _MAX_LINE_CHARS
                if _HAS_CONTENT.search(content):
                    citable[name, number] = content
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
        citable=citable,
        truncated=truncated or cut_lines > 0,
        line_count=count,
        whole_lines=count - cut_lines - hidden_lines,
        total_lines=sum(map(len, sources.values())),
    )


def _split_lines(source: str) -> list[str]:
    """Không dùng `splitlines()`: số dòng phải khớp trình biên dịch và `redactedLines` của NestJS."""
    lines = [line.removesuffix("\r") for line in source.split("\n")]
    if lines[-1] == "":
        lines.pop()  # ký tự xuống dòng cuối file không mở thêm một dòng
    return lines


def _safe_line(line: str) -> str:
    window = _CONTROL.sub(" ", line[: _MAX_LINE_CHARS + _SCRUB_MARGIN_CHARS])
    cut = scrub_pii(window)[:_MAX_LINE_CHARS] + (_CUT_VI if len(line) > _MAX_LINE_CHARS else "")
    return _TAG.sub("‹", cut)
