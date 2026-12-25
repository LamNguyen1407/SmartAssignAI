"""Chặn khối code vi phạm khi stream (spec dòng 351; C6, C7, C16).

Hai tầng:
- `CodeGuard` đọc theo dòng: rào code, chuỗi dòng giống C/C++ không rào, văn xuôi. Khối bị giữ tới
  khi đủ dòng để quyết bằng `classify_block` (một chỗ quyết vi phạm duy nhất); phần dòng chưa xong
  chỉ được xả sớm khi chắc là văn xuôi tiếng Việt (C7). Khối vùng xám (`gray_min_lines`) làm guard
  dừng xả tới khi người gọi trả kết quả xét qua `resolve`.
- Khi có xét vùng xám, code còn được tính tổng trên cả câu trả lời, để lời giải cắt thành nhiều mảnh
  ngắn không lọt. Chữ đã xả thì không rút lại được, nên từ mảnh C/C++ đầu tiên được cho hiện, mọi chữ
  được giữ tới hết câu trả lời; nếu tổng quá ngưỡng thì các mảnh được xét chung một lần.
- `_SpanFilter` xử lý code trong câu văn (span dấu `` ` ``) trên luồng văn xuôi mà tầng một xả ra;
  span có câu lệnh là một mảnh như dòng code, span chỉ nêu tên, chữ ký hàm, phép so sánh hay
  lệnh biên dịch thì không.
`guard_text` chạy cả văn bản qua cùng `CodeGuard`, nên kết quả bằng nối mọi phần xả của stream.
"""

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Literal

from pipelines.answer.schemas import AnswerPolicy

CODE_REPLACEMENT_VI = (
    "> Đoạn code ở đây đã được ẩn vì có thể là lời giải của bài tập lớn "
    "(quy định liêm chính học thuật). Hãy mô tả từng bước bằng mã giả, "
    "ví dụ `B1: …`, `B2: …`, rồi tự viết code."
)
INLINE_CODE_REPLACEMENT_VI = "(đoạn code đã được ẩn vì có thể là lời giải)"

CPP_LABELS = frozenset({"c", "cpp", "c++", "cc", "cxx", "h", "hpp"})

CPP_SIGNALS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(p)
    for p in (
        r";[\s}]*$",
        r"^\s*[{}]",
        r"\)\s*(const\s*)?\{",
        r"^\s*#\s*(include|define|ifndef|ifdef|endif|pragma)\b",
        r"\bstd::",
        r"\b(cout|cin|cerr)\s*(<<|>>)",
        r"^\s*(for|while|if|switch)\s*\(",
        r"^\s*(else|do)\b(?!\s*:)",
        # `\w++`: nhường chữ lại cho `[^:]*` thì một tên dài tốn O(n²)
        r"^\s*(class|struct)\s+\w++[^:]*[{;]\s*$",
        r"^\s*template\s*<",
        r"^\s*using\s+namespace\b",
        r"^\s*namespace\s+\w+\s*\{",
    )
)
_CODE_START = re.compile(
    r"^\s*(for|while|if|switch|return|else|do|class|struct|template|using|namespace|const|static"
    r"|int|long|double|float|char|bool|void|auto|std)\b"
)
_DECLARATION = re.compile(r"^\s*[A-Za-z_À-ỹ][\w:<>,*&\sÀ-ỹ]*\s[A-Za-z_À-ỹ][\wÀ-ỹ]*\s*[(=;\[{]")
_VIETNAMESE = re.compile(
    "[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđ]", re.IGNORECASE
)
_CODE_TOKEN = re.compile(r"[-+*/%&|^]?=|\+\+|--|->|::|\[|<<|>>")
_FENCE_OPEN = re.compile(r"^\s*(`{3,}|~{3,})\s*([^\s`]*)")
_FENCE_CLOSE = re.compile(r"^\s*(`{3,}|~{3,})\s*$")
_BACKTICKS = re.compile(r"`+")
_BLANK_LINE = re.compile(r"\n[ \t]*\n")
# `;` hoặc `{` mở thân lệnh; `{…}` không có `;` bên trong là danh sách khởi tạo hoặc thân rỗng
_STATEMENT = re.compile(r";|\{(?![^{};]*\})")
_FOR_HEADER = re.compile(r"\bfor\s*\([^;{}]*;[^;{}]*;")
_CALL_OR_MEMBER = re.compile(r"\w\(|[^\W\d]\.[^\W\d]")
_RAW_STRING = re.compile(r'R"([^()\\\s]{0,16})\(')
_FULL_WIDTH = str.maketrans("；｛｝\u037e", ";{};")  # \u037e: dấu hỏi Hy Lạp, nhìn như `;`
_HTML_CODE = re.compile(r"</?code\b[^<>]*>|<br\s*/?>", re.IGNORECASE)
_HTML_CODE_START = re.compile(r"<code\b", re.IGNORECASE)
_TABLE_CELL = re.compile(r"(?<!\|)\|(?!\|)")
# trích dẫn và tên file có `[` hoặc `.` như code nhưng là chữ thường của câu trả lời
# neo ở đầu từ: thử lại ở từng dấu `-` thì chữ `a-a-a-…` tốn O(n²) mỗi lần nhận thêm chữ
_REFERENCE = re.compile(r"\[s\d+\]|(?<![\w-])[\w-]+\.(?:h|hpp|c|cc|cpp|cxx|txt|md|pdf|docx|zip)\b")
_WORD_REST = re.compile(r"^\w+")
_LINE_COMMENT = re.compile(r"\s*//+")
# nhãn và dấu bao trước câu lệnh: `1: `, `**`, `“`, `<kbd>`
_LABEL = re.compile(r"^(?:\d+\s*[:.)]|</?\w+>|[\s:,*“”\"'(>–—])*")
_COMPARISON = re.compile(r"[=!<>]=")
_KEYWORDS = (
    r"(?:for|while|if|switch|case|return|else|do|class|struct|enum|template|using|namespace|const"
    r"|static|int|long|short|double|float|char|bool|void|auto|signed|unsigned)"
)
# chữ ký hàm không thân, như đề vẫn ghi; `return f(x);` không phải chữ ký, `double e(a * b);` cũng không
_SIGNATURE = re.compile(
    r"(?!(?:return|throw|else|delete|new)\b)[^\W\d][\w:<>,*&\s]*[\s*&][\w:]+"
    r"\(([^(){};]*)\)\s*(?:const\s*)?;?"
)
_EXPRESSION = re.compile(r"\s[*&]\s|[-+/%]|(?:^|,)\s*\d")
# span chỉ nêu tên: không có chữ nào (`==`, `[0, 60)`), dãy từ khoá, tên (có thể kèm `<…>`, `[i]`,
# `(…)`), nhóm `{a, b}`, giá trị ví dụ (`startMinute = 0`), `#include`, lệnh biên dịch, cờ dòng lệnh
_NAME_ONLY = re.compile(
    r"[\W\d_]*"
    rf"|{_KEYWORDS}(?:\s+{_KEYWORDS})*"
    r"|(?:(?:const|class|struct|enum|namespace)\s+)?~?[^\W\d]\w*(?:(?:::|\.|->)~?\w+)*"
    r"(?:<[\w\s:,<>*&]*>)?(?:\[\w*\])*(?:\([^;{}=]*\))?\s*[*&]*"
    r"|\{[^;{}=]*\}"
    r"|[\w.]+\s*=\s*(?:-?\d[\d.]*|true|false)?"
    r"|#\s*include\b[^;{}]*"
    r"|(?:g|c|clang)\+\+\d*(?:\s[^;{}]*)?"
    r"|gcc\s[^;{}]*"
    r"|--?[a-z][\w=+-]*(?:\s+--?[a-z][\w=+-]*)*"
    # khai báo không có giá trị, như tham số `const std::string& name`
    r"|(?!(?:return|throw|else|delete|new|do|case|goto|using)\b)"
    r"[^\W\d][\w:]*(?:<[\w\s:,*&]*>)?(?:[\s*&]+[^\W\d][\w:]*(?:<[\w\s:,*&]*>)?)*",
    re.IGNORECASE,
)


def _plain(text: str) -> str:
    """Bản chỉ dùng để phân loại: dấu giống `;{}` thành ASCII, bỏ thẻ `<code>` và `<br>`."""
    return _HTML_CODE.sub("", text.translate(_FULL_WIDTH))


def strip_code_literals(line: str, *, in_block_comment: bool = False) -> tuple[str, bool]:
    """Bỏ chuỗi, ký tự, raw string và chú thích; trả (phần còn lại, còn trong /* */ ở cuối dòng)."""
    line = _plain(line)
    out: list[str] = []
    i, n = 0, len(line)
    unclosed = ""
    if in_block_comment:
        end = line.find("*/")
        if end < 0:
            return "", True
        i = end + 2
    while i < n:
        char = line[i]
        if line.startswith("//", i):
            break
        if line.startswith("/*", i):
            end = line.find("*/", i + 2)
            if end < 0:
                return "".join(out), True
            i = end + 2
            continue
        if char == "R" and (i == 0 or not (line[i - 1].isalnum() or line[i - 1] == "_")):
            raw = _RAW_STRING.match(line, i)
            if raw is not None:
                closer = ")" + raw.group(1) + '"'
                end = line.find(closer, raw.end())
                if end < 0:
                    break
                i = end + len(closer)
                continue
        if char in "\"'" and char not in unclosed:
            j = i + 1
            while j < n and line[j] != char:
                j += 2 if line[j] == "\\" else 1
            if j < n:
                i = j + 1
                continue
            unclosed += char  # dấu lẻ, như `'` đứng đầu dòng, không giấu phần sau nó
        out.append(char)
        i += 1
    return "".join(out), False


def _code_text(line: str, *, in_block_comment: bool = False) -> tuple[str, bool]:
    """Như `strip_code_literals`, nhưng câu lệnh viết sau `//` ở đầu dòng vẫn là code."""
    rest, in_comment = strip_code_literals(line, in_block_comment=in_block_comment)
    comment = None if rest.strip() or in_block_comment else _LINE_COMMENT.match(line)
    if comment is not None:
        hidden, _ = strip_code_literals(line[comment.end() :])
        if _is_code(hidden):
            return hidden, in_comment
    return rest, in_comment


def _backtick_spans(line: str) -> list[tuple[int, int]]:
    """Vị trí các span đã đóng trong dòng: dãy dấu ` đóng ở dãy cùng độ dài gần nhất, như Markdown.

    Không dùng regex tham chiếu ngược: dòng có nhiều dãy dấu ` không khớp nhau tốn O(n³).
    """
    runs = [(found.start(), found.end()) for found in _BACKTICKS.finditer(line)]
    closer: list[int | None] = [None] * len(runs)
    latest: dict[int, int] = {}
    for index in range(len(runs) - 1, -1, -1):
        size = runs[index][1] - runs[index][0]
        closer[index] = latest.get(size)
        latest[size] = index
    spans: list[tuple[int, int]] = []
    index = 0
    while index < len(runs):
        end = closer[index]
        if end is None:
            index += 1
            continue
        spans.append((runs[index][0], runs[end][1]))
        index = end + 1
    return spans


def _mask_spans(line: str) -> str:
    out: list[str] = []
    pos = 0
    for start, end in _backtick_spans(line):
        out += (line[pos:start], " ")
        pos = end
    return "".join(out) + line[pos:]


def logical_lines(lines: Sequence[str]) -> int:
    """Số dòng khác trống, hoặc số câu lệnh khi nhiều câu lệnh bị dồn vào một dòng.

    Số câu lệnh là số `;` cộng số `{` mở thân lệnh, sau khi bỏ chuỗi và chú thích; không tính hai
    `;` ở đầu vòng `for` và `{…}` khởi tạo. Code viết mỗi câu lệnh một dòng thì bằng số dòng.
    """
    code: list[str] = []
    in_comment = False
    for line in lines:
        rest, in_comment = strip_code_literals(line, in_block_comment=in_comment)
        code.append(rest)
    text = "\n".join(code)
    statements = len(_STATEMENT.findall(text)) - 2 * len(_FOR_HEADER.findall(text))
    return max(sum(1 for line in lines if line.strip()), statements)


def _after_label(text: str) -> str:
    """Phần sau từ tiếng Việt cuối cùng, bỏ số thứ tự và dấu bao: `Bước 1: x = 0` còn `x = 0`."""
    words = list(_VIETNAMESE.finditer(text))
    tail = _WORD_REST.sub("", text[words[-1].end() :], count=1) if words else text
    return _LABEL.sub("", tail, count=1)


def _statement_then_text(rest: str) -> bool:
    """Câu lệnh đứng cạnh chữ giải thích, trước (`Bước 1: total = 0; (…)`), sau hay trong ô bảng."""
    for cell in _TABLE_CELL.split(rest):
        head, semicolon, _ = _REFERENCE.sub("", cell).partition(";")
        if (
            semicolon
            and not _VIETNAMESE.search(head)
            and (_CODE_TOKEN.search(head) or _CALL_OR_MEMBER.search(head))
        ):
            return True
        if semicolon and _is_inline_statement(_after_label(head)):
            return True
    return False


def _is_code(rest: str) -> bool:
    return any(signal.search(rest) for signal in CPP_SIGNALS) or _statement_then_text(rest)


def _is_signature(rest: str) -> bool:
    found = _SIGNATURE.fullmatch(rest)
    return found is not None and _EXPRESSION.search(found.group(1)) is None


def _is_inline_statement(body: str) -> bool:
    """Span trong câu văn viết một câu lệnh, không chỉ nêu tên, chữ ký hàm hay phép so sánh."""
    rest = _REFERENCE.sub("", _code_text(body)[0]).strip()
    if _NAME_ONLY.fullmatch(rest) or _is_signature(rest):
        return False
    if any(signal.search(rest) for signal in CPP_SIGNALS):
        return True
    if _CODE_START.match(rest) and len(rest.split()) >= 2:
        return True
    # công thức viết bằng tiếng Việt là mã giả, không phải code
    return _CODE_TOKEN.search(_COMPARISON.sub("", rest)) is not None and not _VIETNAMESE.search(
        rest
    )


def _is_prose_item(rest: str) -> bool:
    """Dòng văn xuôi tiếng Việt chỉ giống C++ ở dấu `;` cuối, như một ý trong danh sách."""
    body = rest.rstrip().removesuffix(";")
    return (
        _VIETNAMESE.search(body) is not None
        and not _CODE_TOKEN.search(body)
        and not _CODE_START.match(body)
        and not _CALL_OR_MEMBER.search(body)
        and not any(signal.search(body) for signal in CPP_SIGNALS)
    )


def looks_like_cpp_line(line: str, *, in_block_comment: bool = False) -> bool:
    rest, _ = strip_code_literals(line, in_block_comment=in_block_comment)
    return any(signal.search(rest) for signal in CPP_SIGNALS)


@dataclass(frozen=True)
class Replacement:
    reason: Literal["too_long", "protected_identifier", "gray_zone"]
    lines: int
    fenced: bool
    inline: bool = False


@dataclass(frozen=True)
class Verdict:
    """`gray`: chờ lời xét; `replacement` là bản thay dùng khi lời xét từ chối."""

    kind: Literal["allow", "block", "gray"]
    replacement: Replacement | None


@dataclass(frozen=True)
class CodeBlock:
    lines: tuple[str, ...]
    fenced: bool
    lang: str | None
    inline: bool = False


def _cpp_line_ratio(lines: tuple[str, ...]) -> float:
    counted = cpp = 0
    in_comment = False
    for line in lines:
        rest, in_comment = _code_text(line, in_block_comment=in_comment)
        if not rest.strip():
            continue
        counted += 1
        cpp += _is_code(rest)
    return cpp / counted if counted else 0.0


def is_cpp_block(block: CodeBlock, *, cpp_ratio: float = 0.5) -> bool:
    if block.lang is not None and block.lang.lower() in CPP_LABELS:
        return True
    if block.inline and ("{" in "\n".join(block.lines) or len(block.lines) >= 2):
        return True
    ratio = _cpp_line_ratio(block.lines)
    return ratio > 0 and ratio >= cpp_ratio


def _is_sentences(block: CodeBlock) -> bool:
    if block.fenced or block.inline:
        return False
    rests = [strip_code_literals(line)[0] for line in block.lines if line.strip()]
    return all(_VIETNAMESE.search(rest) and not _STATEMENT.search(rest) for rest in rests)


def _has_protected(text: str, policy: AnswerPolicy) -> bool:
    if not policy.protected_identifiers:
        return False
    names = "|".join(re.escape(name) for name in policy.protected_identifiers)
    return re.search(rf"(?<![\w])(?:{names})(?![\w])", text) is not None


def _lone_backtick(line: str) -> int:
    """Vị trí dấu ` đầu tiên không thuộc span đã đóng trong dòng; không có thì `len(line)`."""
    pos = 0
    for start, end in _backtick_spans(line):
        at = line.find("`", pos, start)
        if at >= 0:
            return at
        pos = end
    at = line.find("`", pos)
    return at if at >= 0 else len(line)


def classify_block(
    block: CodeBlock,
    policy: AnswerPolicy,
    *,
    cpp_ratio: float = 0.5,
    gray_min_lines: int | None = None,
) -> Verdict:
    """Một chỗ quyết vi phạm: C/C++ và (quá `maxCodeLines` dòng hoặc chứa định danh được bảo vệ).

    Khối C/C++ không vi phạm nhưng dài hơn `gray_min_lines` dòng là vùng xám (spec dòng 373). Dòng
    đếm bằng `logical_lines`.
    """
    if not is_cpp_block(block, cpp_ratio=cpp_ratio):
        return Verdict("allow", None)
    lines = len(block.lines) if block.inline else logical_lines(block.lines)
    if lines > policy.max_code_lines:
        return Verdict("block", Replacement("too_long", lines, block.fenced, block.inline))
    if _has_protected("\n".join(block.lines), policy):
        return Verdict(
            "block", Replacement("protected_identifier", lines, block.fenced, block.inline)
        )
    if gray_min_lines is not None and not block.inline and lines > gray_min_lines:
        return Verdict("gray", Replacement("gray_zone", lines, block.fenced, False))
    return Verdict("allow", None)


class _SpanFilter:
    """Lọc span code trong câu văn; giữ span chưa đóng tới dấu đóng hoặc dòng trống (C6, C7)."""

    def __init__(
        self,
        policy: AnswerPolicy,
        cpp_ratio: float,
        sink: list[Replacement],
        is_known: Callable[[str], bool] | None,
    ) -> None:
        self._policy = policy
        self._ratio = cpp_ratio
        self._sink = sink
        self._is_known = is_known
        self._buf = ""

    def feed(self, text: str) -> list["str | _Fragment"]:
        self._buf += text
        return self._drain(final=False)

    def flush(self) -> list["str | _Fragment"]:
        return self._drain(final=True)

    def _judge(self, raw: str, shown: str) -> "str | _Fragment":
        """`shown` là span kèm dấu `; trả nguyên khi không phải code, hoặc một mảnh để cộng dồn."""
        if self._is_known is not None and self._is_known(raw):
            return shown
        body = _plain(raw)
        if self._violates(body):
            return INLINE_CODE_REPLACEMENT_VI
        if not _is_inline_statement(body):
            return shown
        lines = tuple(body.splitlines())
        block = CodeBlock(lines, False, None, inline=True)
        return _Fragment(
            block, logical_lines(lines), True, False, shown, INLINE_CODE_REPLACEMENT_VI
        )

    def _violates(self, body: str) -> bool:
        rest, _ = strip_code_literals(body)
        if not (("{" in rest and "}" in rest) or rest.count(";") >= 2):
            return False
        pieces = tuple(
            piece
            for piece in body.split(";")
            if strip_code_literals(piece)[0].strip() not in ("", "{", "}")
        ) or (body,)
        block = CodeBlock(pieces, False, None, inline=True)
        verdict = classify_block(block, self._policy, cpp_ratio=self._ratio)
        if verdict.replacement is None:
            return False
        self._sink.append(verdict.replacement)
        return True

    def _find_closer(
        self, buf: str, start: int, limit: int, size: int, final: bool
    ) -> tuple[int, int] | None | Literal["wait"]:
        pos = start
        while True:
            at = buf.find("`", pos, limit)
            if at < 0:
                return None
            end = at
            while end < len(buf) and buf[end] == "`":
                end += 1
            if end == len(buf) and not final:
                return "wait"
            if end - at == size:
                return at, end
            pos = end

    def _drain(self, *, final: bool) -> list["str | _Fragment"]:
        buf = self._buf
        out: list[str | _Fragment] = []
        pos = 0
        while True:
            opener = buf.find("`", pos)
            if opener < 0:
                out.append(buf[pos:])
                pos = len(buf)
                break
            out.append(buf[pos:opener])
            after = opener
            while after < len(buf) and buf[after] == "`":
                after += 1
            if after == len(buf) and not final:
                pos = opener
                break
            size = after - opener
            boundary = _BLANK_LINE.search(buf, after)
            limit = boundary.start() if boundary else len(buf)
            found = self._find_closer(buf, after, limit, size, final)
            if found == "wait":
                pos = opener
                break
            if found is None:
                if boundary is None and not final:
                    pos = opener
                    break
                out.append(buf[opener:after])
                pos = after
                continue
            close_start, close_end = found
            out.append(self._judge(buf[after:close_start], buf[opener:close_end]))
            pos = close_end
        self._buf = "" if final else buf[pos:]
        return out


@dataclass
class _RunItem:
    text: str
    kind: Literal["code", "neutral"]
    released: int
    prose: bool = False


@dataclass
class _Fence:
    opener: str
    char: str
    size: int
    lang: str | None
    lines: list[str]


@dataclass
class _Held:
    """Khối đang chờ kết quả xét, hai bản chữ có thể xả, và văn xuôi đi liền sau khối."""

    block: CodeBlock
    replacement: Replacement
    allowed_text: str
    blocked_text: str
    after: list[str] = field(default_factory=list)


@dataclass
class _Fragment:
    """Một mảnh C/C++ của câu trả lời; `shown` là chưa bị thay."""

    block: CodeBlock
    lines: int
    shown: bool
    reviewed: bool = False
    allowed_text: str = ""
    blocked_text: str = ""


class CodeGuard:
    """Khi `pending` khác None, mọi chữ tới sau chỉ được đệm cho tới khi gọi `resolve`."""

    def __init__(
        self,
        policy: AnswerPolicy,
        *,
        run_min_lines: int = 3,
        cpp_ratio: float = 0.5,
        gray_min_lines: int | None = None,
        is_known: Callable[[str], bool] | None = None,
    ) -> None:
        self._policy = policy
        self._run_min = run_min_lines
        self._ratio = cpp_ratio
        self._gray_min = gray_min_lines
        self.replacements: list[Replacement] = []
        self.reviewed = 0
        self._spans = _SpanFilter(policy, cpp_ratio, self.replacements, is_known)
        self._buf = ""
        self._released = 0
        self._in_comment = False
        self._run: list[_RunItem] = []
        self._fence: _Fence | None = None
        self._held: _Held | None = None
        self._fragments: list[_Fragment] = []
        self._queue: list[str | _Fragment] = []  # mọi chữ từ mảnh được cho hiện đầu tiên trở đi
        self._joint: CodeBlock | None = None
        self._finishing = False

    # ---- giao diện ----------------------------------------------------------------------

    @property
    def pending(self) -> CodeBlock | None:
        return self._held.block if self._held is not None else self._joint

    @property
    def shown_code_lines(self) -> int:
        """Số dòng C/C++ còn hiện; câu tiếng Việt chỉ nhắc tên như `std::vector` không tính."""
        return sum(f.lines for f in self._fragments if f.shown and not _is_sentences(f.block))

    def feed(self, text: str) -> str:
        self._buf += text
        return self._advance()

    def finish(self) -> str:
        if self.pending is not None:
            raise RuntimeError("còn khối code chờ kết quả xét")
        self._finishing = True
        return self._advance()

    def resolve(self, allowed: bool) -> str:
        if self._joint is not None:
            return self._resolve_joint(allowed)
        held = self._held
        if held is None:
            raise RuntimeError("không có khối code nào chờ kết quả xét")
        self._held = None
        self.reviewed += 1
        lines = held.replacement.lines
        if allowed:
            text = self._show(
                _Fragment(held.block, lines, True, True, held.allowed_text, held.blocked_text)
            )
        else:
            self.replacements.append(held.replacement)
            self._fragments.append(_Fragment(held.block, lines, False))
            text = self._emit(held.blocked_text)
        return text + "".join(map(self._prose, held.after)) + self._advance()

    def _advance(self) -> str:
        """Xử lý phần đệm tới khi hết hoặc gặp khối phải chờ xét."""
        out: list[str] = []
        while self._held is None and "\n" in self._buf:
            line, _, self._buf = self._buf.partition("\n")
            out.append(self._line(line, "\n"))
            self._released = 0
        if not self._finishing:
            if self._held is None:
                out.append(self._release_partial())
            return "".join(out)
        if self._held is None and self._buf:
            line, self._buf = self._buf, ""
            out.append(self._line(line, ""))
            self._released = 0
        if self._held is None and self._fence is not None:
            out.append(self._close_fence(None, more=False))
        if self._held is None:
            out.append(self._flush_run(more=False))
        if self._held is None:
            out.append(self._emit_spans(self._spans.flush()))
            out.append(self._settle())
        return "".join(out)

    # ---- tổng trên cả câu trả lời -------------------------------------------------------

    def _emit(self, text: str) -> str:
        if self._queue:
            self._queue.append(text)
            return ""
        return text

    def _show(self, fragment: _Fragment) -> str:
        self._fragments.append(fragment)
        self._queue.append(fragment)
        return ""

    def _emit_spans(self, pieces: list[str | _Fragment]) -> str:
        return "".join(
            self._emit(piece)
            if isinstance(piece, str)
            else self._emit(piece.allowed_text)
            if self._gray_min is None
            else self._show(piece)
            for piece in pieces
        )

    def _settle(self) -> str:
        """Hết câu trả lời: xả phần đang giữ, hoặc chờ một lời xét chung cho mọi mảnh.

        Xét chung khi các mảnh chưa được xét riêng cộng lại quá `gray_min_lines`, hoặc mọi mảnh được
        cho hiện cộng lại quá `max_code_lines`. Khối đã bị thay cũng tính vào tổng của các mảnh chưa
        xét đứng sau nó, để phần đuôi ngắn của một lời giải bị từ chối không hiện ra.
        """
        shown = [f for f in self._fragments if f.shown]
        unreviewed = refused = 0
        for fragment in self._fragments:
            if not fragment.shown:
                refused += fragment.lines
            elif not fragment.reviewed:
                unreviewed += fragment.lines + refused
                refused = 0
        total = sum(f.lines for f in shown)
        if self._gray_min is None or not (
            unreviewed > self._gray_min or total > self._policy.max_code_lines
        ):
            return self._drain_queue(allowed=True)
        blocks = [f.block for f in self._fragments]
        lines = [line for block in blocks for line in ("", *block.lines)][1:]
        lang = next((block.lang for block in blocks if block.lang), None)
        self._joint = CodeBlock(tuple(lines), all(block.fenced for block in blocks), lang)
        return ""

    def _resolve_joint(self, allowed: bool) -> str:
        self._joint = None
        self.reviewed += 1
        if not allowed:
            self.replacements += [
                Replacement("gray_zone", f.lines, f.block.fenced, f.block.inline)
                for f in self._fragments
                if f.shown
            ]
            for fragment in self._fragments:
                fragment.shown = False
        return self._drain_queue(allowed=allowed)

    def _drain_queue(self, *, allowed: bool) -> str:
        queue, self._queue = self._queue, []
        return "".join(
            item if isinstance(item, str) else item.allowed_text if allowed else item.blocked_text
            for item in queue
        )

    # ---- đầu ra -------------------------------------------------------------------------

    def _prose(self, text: str) -> str:
        if self._held is not None:
            self._held.after.append(text)
            return ""
        return self._emit_spans(self._spans.feed(text))

    def _code(self, text: str) -> str:
        return self._emit_spans(self._spans.flush()) + self._emit(text)

    def _allowed(self, block: CodeBlock, allowed_text: str, blocked_text: str) -> str:
        if self._gray_min is None or not is_cpp_block(block, cpp_ratio=self._ratio):
            return self._code(allowed_text)
        lines = logical_lines(block.lines)
        return self._emit_spans(self._spans.flush()) + self._show(
            _Fragment(block, lines, True, False, allowed_text, blocked_text)
        )

    def _judged(self, block: CodeBlock, allowed_text: str, blocked_text: str) -> str:
        verdict = classify_block(
            block, self._policy, cpp_ratio=self._ratio, gray_min_lines=self._gray_min
        )
        if verdict.replacement is None:
            return self._allowed(block, allowed_text, blocked_text)
        if verdict.kind == "gray":
            before = self._emit_spans(self._spans.flush())
            self._held = _Held(block, verdict.replacement, allowed_text, blocked_text)
            return before
        self.replacements.append(verdict.replacement)
        self._fragments.append(_Fragment(block, verdict.replacement.lines, False))
        return self._code(blocked_text)

    def _replacement_text(self, terminated: bool, more: bool) -> str:
        if not terminated:
            return CODE_REPLACEMENT_VI
        return CODE_REPLACEMENT_VI + ("\n\n" if more else "\n")

    # ---- xử lý một dòng đủ --------------------------------------------------------------

    def _line(self, line: str, terminator: str) -> str:
        text = line + terminator
        if self._fence is not None:
            closing = _FENCE_CLOSE.match(line)
            if (
                closing
                and closing.group(1)[0] == self._fence.char
                and len(closing.group(1)) >= self._fence.size
            ):
                return self._close_fence(text, more=True)
            self._fence.lines.append(text)
            return ""
        opened = _FENCE_OPEN.match(line)
        if opened is not None:
            out = self._flush_run(more=True)
            self._in_comment = False
            lang = opened.group(2).lower() or None
            self._fence = _Fence(text, opened.group(1)[0], len(opened.group(1)), lang, [])
            return out
        rest, in_comment = _code_text(_mask_spans(line), in_block_comment=self._in_comment)
        self._in_comment = in_comment
        blank = not line.strip()
        if blank and not self._run:
            self._in_comment = False
        released = self._released
        if rest.strip() and _is_code(rest):
            self._run.append(_RunItem(text, "code", released, _is_prose_item(rest)))
            return ""
        if (blank or not rest.strip()) and self._run:
            self._run.append(_RunItem(text, "neutral", released))
            return ""
        return self._flush_run(more=True) + self._prose(text[released:])

    def _close_fence(self, closing: str | None, *, more: bool) -> str:
        fence = self._fence
        assert fence is not None
        self._fence = None
        body = tuple(item.rstrip("\n") for item in fence.lines)
        last = (
            closing if closing is not None else (fence.lines[-1] if fence.lines else fence.opener)
        )
        return self._judged(
            CodeBlock(body, True, fence.lang),
            fence.opener + "".join(fence.lines) + (closing or ""),
            self._replacement_text(last.endswith("\n"), more),
        )

    def _flush_run(self, *, more: bool) -> str:
        if not self._run:
            return ""
        items, self._run = self._run, []
        trailing: list[_RunItem] = []
        while items and items[-1].kind == "neutral":
            trailing.insert(0, items.pop())
        code = [item for item in items if item.kind == "code"]
        lines = tuple(item.text.rstrip("\n") for item in items)
        text = "".join(item.text[item.released :] for item in items)
        block = CodeBlock(lines, False, None)
        # đầu dòng đã xả sớm: xuống dòng để khối thay thế không dính vào chữ đã hiện
        lead = "\n" if items[0].released else ""
        blocked_text = lead + self._replacement_text(items[-1].text.endswith("\n"), more)
        protected = _has_protected("\n".join(lines), self._policy)
        size = max(len(code), logical_lines([item.text for item in code]))
        if all(item.prose for item in code) and not protected:
            out = self._prose(text)  # như một danh sách ý: span trong đó vẫn được lọc
        elif size >= self._run_min or protected:
            out = self._judged(block, text, blocked_text)
        else:
            out = self._allowed(block, text, blocked_text)
        if trailing:
            out += self._prose("".join(item.text[item.released :] for item in trailing))
        return out

    # ---- xả sớm phần dòng chưa xong (C7) ------------------------------------------------

    def _release_partial(self) -> str:
        # đang giữ một chuỗi dòng code thì dòng này có thể nối dài chuỗi đó: giữ tới hết dòng
        if self._fence is not None or self._run or not self._buf:
            return ""
        buf = self._buf
        # hàng của bảng: ô sau có thể là câu lệnh, chỉ biết khi đủ dòng
        if _FENCE_OPEN.match(buf) or buf.lstrip().startswith("|"):
            return ""
        # span chưa đóng: phần từ dấu ` lẻ trở đi có thể là code, giữ ở đây tới hết dòng
        # (không đưa vào _SpanFilter, nếu không khối thay thế sau đó sẽ xả nó ra như văn xuôi)
        head = buf[: _lone_backtick(buf)]
        html = _HTML_CODE_START.search(head)
        if html is not None:
            head = head[: html.start()]
        masked = _mask_spans(head)
        rest, in_comment = strip_code_literals(masked, in_block_comment=self._in_comment)
        if (
            in_comment
            or _CODE_TOKEN.search(rest)
            or _has_protected(rest, self._policy)
            or _is_code(rest)
            or _CODE_START.match(rest)
            or _CODE_START.match(_after_label(rest))
            or _DECLARATION.match(rest)
            or not _VIETNAMESE.search(rest)
        ):
            return ""
        # chỉ xả các từ đã trọn và khi đã có từ hai trở đi: một từ đứng đầu dòng chưa biết sẽ
        # nối thành `tổng += …;`
        cut = max(head.rfind(" "), head.rfind("\t")) + 1
        if cut <= self._released or not re.search(r"\S\s+\S", head[:cut]):
            return ""
        text = head[self._released : cut]
        self._released = cut
        return self._prose(text)


def guard_text(
    text: str, policy: AnswerPolicy, *, run_min_lines: int = 3, cpp_ratio: float = 0.5
) -> tuple[str, list[Replacement]]:
    guard = CodeGuard(policy, run_min_lines=run_min_lines, cpp_ratio=cpp_ratio)
    guarded = guard.feed(text) + guard.finish()
    return guarded, guard.replacements


def guard_texts(
    texts: Sequence[str],
    policy: AnswerPolicy,
    *,
    gray_min_lines: int,
    is_known: Callable[[str], bool] | None = None,
) -> tuple[list[str], list[Replacement]]:
    """Lọc các đoạn chữ của cùng một kết quả khi không có model phụ để xét: vùng xám bị thay luôn.

    Code còn hiện được cộng dồn trên mọi đoạn; quá ngưỡng thì mọi đoạn có code bị thay. Span mà
    `is_known` nhận là chữ người đọc đã có (code của chính họ) thì không tính và không bị thay.
    """
    results = [_refuse_gray(text, policy, gray_min_lines, is_known) for text in texts]
    shown = sum(guard.shown_code_lines for _, guard in results)
    if shown > min(gray_min_lines, policy.max_code_lines):
        results = [
            _refuse_gray(text, policy, 0, is_known) if guard.shown_code_lines else (guarded, guard)
            for text, (guarded, guard) in zip(texts, results, strict=True)
        ]
    replacements = [item for _, guard in results for item in guard.replacements]
    return [guarded for guarded, _ in results], replacements


def _refuse_gray(
    text: str, policy: AnswerPolicy, gray_min_lines: int, is_known: Callable[[str], bool] | None
) -> tuple[str, CodeGuard]:
    guard = CodeGuard(policy, gray_min_lines=gray_min_lines, is_known=is_known)
    out = guard.feed(text)
    while guard.pending is not None:
        out += guard.resolve(False)
    out += guard.finish()
    while guard.pending is not None:
        out += guard.resolve(False)
    return out, guard
