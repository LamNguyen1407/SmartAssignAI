"""Tách token C++ như pha 1–3 của bộ tiền xử lý: nối dòng, bỏ comment và chuỗi, tìm chỉ thị nạp file.

tree-sitter không nối dòng và trả thân `#define` thành một khối chữ, nên include và từ bị cấm được
tìm ở đây. Mỗi byte chỉ đi qua một lần: thời gian tuyến tính theo cỡ file.
"""

import re
from bisect import bisect_right
from collections import defaultdict
from collections.abc import Callable, Collection
from dataclasses import dataclass

_BOM = b"\xef\xbb\xbf"
_LONE_CR = re.compile(rb"\r(?!\n)")
# GCC cho phép khoảng trắng giữa dấu gạch chéo ngược và chỗ xuống dòng.
_SPLICE = re.compile(rb"\\[ \t\v\f\r]*+\n")
_COMMENT = rb"//[^\n]*+|/\*(?s:.*?)\*/"
_TOKEN = re.compile(
    rb"""(?P<newline>\n)
    |(?P<space>[ \t\v\f\r]++)
    |(?P<comment>"""
    + _COMMENT
    + rb"""|/\*(?s:.*+))
    |(?:u8|[uUL])?R(?P<raw>")
    |(?P<string>(?:u8|[uUL])?"(?:[^"\\\n]|\\[^\n])*+"?)
    |(?P<char>(?:u8|[uUL])?'(?:[^'\\\n]|\\[^\n])*+'?)
    |(?P<number>\.?[0-9](?:[eEpP][+-]|'?[0-9A-Za-z_]|\.)*+)
    |(?P<word>[A-Za-z_$\x80-\xff][A-Za-z0-9_$\x80-\xff]*+)
    |(?P<hash>\#|%:)
    |(?P<other>[^\s\w"'/\#%$.\\\x80-\xff]++|(?s:.))""",
    re.VERBOSE,
)
_COMMENTS = re.compile(_COMMENT)
_NOT_NEWLINE = re.compile(rb"[^\n]")
_GAP = rb"(?:[ \t\v\f\r]|" + _COMMENT + rb")*+"
_DIRECTIVE_NAME = re.compile(_GAP + rb"([A-Za-z_]\w*+)")
_HEADER_NAME = re.compile(_GAP + rb"""(<[^>\n]*+>|"[^"\n]*+")""")
_MACRO_HEADER = re.compile(_GAP + rb"([^\n/]*+)")
_RAW_OPENING = re.compile(rb'"([^ ()\\\t\v\f\r\n]{0,16})\(')
_INCLUDE_DIRECTIVES = (b"include", b"include_next", b"import")
_CHECK_EVERY = 16_384  # token


@dataclass(frozen=True)
class Include:
    path: str
    line: int
    system: bool


def _clean(data: bytes) -> bytes:
    """Làm sạch đầu vào như GCC (BOM, CR đứng một mình, NUL), giữ nguyên độ dài."""
    if data.startswith(_BOM):
        data = b" " * len(_BOM) + data[len(_BOM) :]
    return _LONE_CR.sub(b"\n", data).replace(b"\0", b" ")


class _Splices:
    """Đổi vị trí giữa file gốc và bản đã nối dòng."""

    def __init__(self, original: bytes) -> None:
        self.original = original
        pieces: list[bytes] = []
        # Vị trí (trong bản nối) của mỗi chỗ nối, và tổng số byte đã bỏ tới hết chỗ đó.
        self.offsets: list[int] = []
        self._original_ends: list[int] = []
        self._removed = [0]
        end = 0
        for match in _SPLICE.finditer(original):
            pieces.append(original[end : match.start()])
            end = match.end()
            self.offsets.append(match.start() - self._removed[-1])
            self._original_ends.append(end)
            self._removed.append(self._removed[-1] + end - match.start())
        pieces.append(original[end:])
        self.text = b"".join(pieces)

    def to_original(self, offset: int) -> int:
        return offset + self._removed[bisect_right(self.offsets, offset)]

    def to_spliced(self, original_offset: int) -> int:
        return original_offset - self._removed[bisect_right(self._original_ends, original_offset)]


class Scan:
    """`code`: chương trình đã nối dòng, comment và chữ trong chuỗi được thay bằng chỗ trống."""

    def __init__(self, data: bytes, checkpoint: Callable[[], None]) -> None:
        """`checkpoint` được gọi đều đặn; ném lỗi thì việc tách dừng."""
        self._splices = _Splices(_clean(data))
        self._words: defaultdict[bytes, list[int]] = defaultdict(list)
        self._includes: list[tuple[bytes, int]] = []
        self._comments: list[tuple[int, int]] = []
        # Vị trí trong `code` và trong bản nối dòng ngay sau mỗi chỗ thay.
        self._code_marks = [0]
        self._text_marks = [0]
        self.code = self._scan(checkpoint)
        newlines = [match.end() for match in re.finditer(rb"\n", self._splices.text)]
        self._line_starts = sorted(newlines + self._splices.offsets)

    def includes(self) -> list[Include]:
        return [
            Include(
                path.decode("utf-8", errors="replace"), self._line(offset), path.startswith(b"<")
            )
            for path, offset in self._includes
        ]

    def word_lines(self, words: Collection[str]) -> list[tuple[str, int]]:
        """Từ và dòng của mọi token trùng trọn với một từ trong `words`, theo thứ tự trong file."""
        found = sorted(
            (at, word) for word in set(words) for at in self._words.get(word.encode(), ())
        )
        return [(word, self._line(at)) for at, word in found]

    def words(self) -> frozenset[str]:
        """Mọi token mà `word_lines` tra được."""
        return frozenset(word.decode("utf-8", errors="replace") for word in self._words)

    def without_comments(self) -> bytes:
        """File gốc với chữ trong comment thành dấu cách; độ dài và số dòng không đổi."""
        original = self._splices.original
        pieces: list[bytes] = []
        copied = 0
        for first, end in self._comments:
            start = self._splices.to_original(first)
            stop = self._splices.to_original(end - 1) + 1
            pieces += (original[copied:start], _NOT_NEWLINE.sub(b" ", original[start:stop]))
            copied = stop
        return b"".join([*pieces, original[copied:]])

    def code_line(self, offset: int) -> int:
        mark = bisect_right(self._code_marks, offset) - 1
        return self._line(self._text_marks[mark] + offset - self._code_marks[mark])

    def _line(self, offset: int) -> int:
        return bisect_right(self._line_starts, offset) + 1

    def _scan(self, checkpoint: Callable[[], None]) -> bytes:
        text = self._splices.text
        code: list[bytes] = []
        copied = 0
        code_length = 0
        position = 0
        at_line_start = True
        tokens = 0
        while (match := _TOKEN.match(text, position)) is not None:
            if tokens % _CHECK_EVERY == 0:
                checkpoint()
            tokens += 1
            start, position = position, match.end()
            kind = match.lastgroup
            replacement: bytes | None = None
            if kind == "newline":
                at_line_start = True
                continue
            if kind == "space":
                continue
            if kind == "comment":
                replacement = b" "
                self._comments.append((start, position))
            elif kind == "raw":
                position = self._raw_string_end(match.start("raw"))
                replacement = b'""'
            elif kind == "string":
                replacement = b'""'
            elif kind == "char":
                replacement = b"'0'"
            elif kind == "word":
                self._words[match[0]].append(start)
            elif kind == "hash" and at_line_start:
                position = self._directive(start, position)
                if match[0] == b"%:":
                    replacement = b"#"
            if kind != "comment":
                at_line_start = False
            if replacement is not None:
                code += (text[copied:start], replacement)
                code_length += start - copied + len(replacement)
                copied = match.end() if kind == "hash" else position
                self._code_marks.append(code_length)
                self._text_marks.append(copied)
        checkpoint()
        code.append(text[copied:])
        return b"".join(code)

    def _directive(self, start: int, position: int) -> int:
        """Ghi lại include; trả vị trí sau phần đã đọc (tên chỉ thị không tính là từ)."""
        text = self._splices.text
        name = _DIRECTIVE_NAME.match(text, position)
        if name is None:
            return position
        self._skip_gap(position, name.start(1))
        if name[1] not in _INCLUDE_DIRECTIVES:
            return name.end()
        if header := _HEADER_NAME.match(text, name.end()):
            self._skip_gap(name.end(), header.start(1))
            self._includes.append((header[1], start))
            return header.end()
        macro = _MACRO_HEADER.match(text, name.end())
        self._includes.append((macro[1].strip() if macro else b"", start))
        return name.end()

    def _skip_gap(self, start: int, end: int) -> None:
        """Comment nằm trong chỉ thị: vòng tách token không đi qua đoạn này."""
        found = _COMMENTS.finditer(self._splices.text, start, end)
        self._comments += (match.span() for match in found)

    def _raw_string_end(self, quote: int) -> int:
        """Trong raw string việc nối dòng bị huỷ, nên tìm chỗ đóng trên file gốc."""
        original = self._splices.original
        opening = _RAW_OPENING.match(original, self._splices.to_original(quote))
        if opening is None:
            return quote + 1
        closing = b")" + opening[1] + b'"'
        end = original.find(closing, opening.end())
        if end < 0:
            return len(self._splices.text)
        return self._splices.to_spliced(end + len(closing))
