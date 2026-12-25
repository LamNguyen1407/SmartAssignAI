"""So hai phiên bản đề theo mục, trên trang đã đọc nên không phụ thuộc định dạng file (spec 8.1)."""

import re
import unicodedata
from collections import defaultdict
from collections.abc import Hashable, Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher
from itertools import groupby
from typing import Literal

from pipelines.kb.store import KbPage
from pipelines.readers import ReaderLimits
from pipelines.readers.markdown import split_markdown

# trần số bước của `difflib`, tính trước mỗi bước nên không phụ thuộc máy; hết thì thôi so chi tiết
MAX_WORD_PAIRS = 10_000_000  # một mục
MAX_TOTAL_WORD_PAIRS = 60_000_000  # cả tài liệu
MAX_TITLE_PAIRS = 10_000_000  # khớp tiêu đề gần giống
MATCHED_TITLE_CHARS = 200
MAX_TITLE_CHARS = 300  # tiêu đề và khoá trong kết quả
CONTEXT_WORDS = 12
PREFACE_KEY = "pre:"
PREFACE_TITLE = "(Phần đầu, không có tiêu đề)"
ELLIPSIS = "…"
EMPTY_CELL = "(trống)"

_NUMBER = re.compile(r"^\s*(\d+(?:\.\d+)*)")
_NUMBER_PREFIX = re.compile(r"^\s*\d+(?:\.\d+)*[.)]?\s*")
_FENCE = re.compile(r"^\s*(`{3,}|~{3,})[^`]*$")
_TABLE_ROW = re.compile(r"^\s*\|(?!\|)")
_CELL_BORDER = re.compile(r"(?<!\\)\|")
# hàng kẻ của bảng, đường kẻ ngang; `{3,}+` để một dòng gạch rất dài không so khớp bậc hai
_RULE_LINE = re.compile(r"^[\s|:]*[-=]{3,}+[\s|:=-]*$")
# bộ đọc PDF trả ký hiệu của font Symbol thành ký tự điều khiển hoặc vùng dùng riêng
_UNPRINTABLE = re.compile(r"[\x00-\x08\x0e-\x1f\x7f\ue000-\uf8ff]")
_BULLET_GLYPHS = "\x7f\uf0b7\uf0a7"
# dấu đầu dòng mỗi định dạng ghi một kiểu; "+" và ">" trước chữ số là dấu của con số
_LINE_MARK = re.compile(r"^\s*(?:(?:#{1,6}|[-*•]|[+>](?!\s*\d)|\[U\+[0-9A-F]{4}\])\s+)+")
_ORDINAL = re.compile(r"^\s*(\d{1,2})[.)]\s+")
_CODE_SPAN = re.compile(r"(?<!`)(`{1,2})([^`]++)\1(?!`)")
_CODE_SLOT = re.compile(r"\x00(\d+)\x00")
# chỉ bỏ dấu nhấn mạnh đi thành cặp: "int *a, int *b" không có cặp nào
_EMPHASIS = (
    re.compile(r"(?<![\w*\\])(\*{1,3})(?![\s*])([^*]++)(?<![\s\\])\1(?![\w*])"),
    re.compile(
        r"(?<![\w\\])(_{1,3})(?![\s_])((?:[^_]|(?<=[^\W_])_+(?=[^\W_]))++)(?<![\s\\])\1(?!\w)"
    ),
)


@dataclass(frozen=True)
class DiffSection:
    key: str
    title: str
    text: str
    parent: str = ""  # tên mục cha, để phân biệt các mục con trùng tên


@dataclass(frozen=True)
class DiffOp:
    tag: Literal["equal", "replace", "delete", "insert"]
    old: str
    new: str


@dataclass(frozen=True)
class SectionChange:
    status: Literal["changed", "added", "removed"]
    old_key: str | None
    new_key: str | None
    old_title: str | None
    new_title: str | None
    ops: tuple[DiffOp, ...]
    truncated: bool = False  # chính mục này mất chữ


@dataclass(frozen=True)
class VersionDiff:
    sections: tuple[SectionChange, ...]
    unchanged_count: int
    truncated: bool


def to_json(diff: VersionDiff, previous_document_id: str, previous_version: int) -> dict:
    return {
        "previousDocumentId": previous_document_id,
        "previousVersion": previous_version,
        "sections": [
            {
                "status": s.status,
                "oldKey": s.old_key,
                "newKey": s.new_key,
                "oldTitle": s.old_title,
                "newTitle": s.new_title,
                "ops": [{"tag": op.tag, "old": op.old, "new": op.new} for op in s.ops],
                "truncated": s.truncated,
            }
            for s in diff.sections
        ],
        "unchangedCount": diff.unchanged_count,
        "truncated": diff.truncated,
    }


def _visible(match: re.Match[str]) -> str:
    glyph = match[0]
    return " • " if glyph in _BULLET_GLYPHS else f" [U+{ord(glyph):04X}] "


def _inline_text(text: str) -> str:
    """Bỏ dấu nhấn mạnh và dấu bao đoạn code của Markdown; chữ trong đoạn code giữ nguyên."""
    spans: list[str] = []

    def keep(match: re.Match[str]) -> str:
        spans.append(match[2])
        return f"\x00{len(spans) - 1}\x00"

    text = _CODE_SPAN.sub(keep, text)
    for _ in range(2):  # đậm bọc nghiêng
        for pair in _EMPHASIS:
            text = pair.sub(r"\2", text)
    return _CODE_SLOT.sub(lambda match: spans[int(match[1])], text)


def diff_tokens(text: str, fmt: str = "md", other: str = "docx") -> list[str]:
    """Các từ của văn bản `fmt` để so với một văn bản `other`.

    Cùng định dạng thì chỉ bỏ cú pháp chắc chắn không phải nội dung. Khác định dạng thì bỏ thêm dấu
    đầu dòng và đường kẻ, thứ mà mỗi bộ đọc ghi một kiểu.
    """
    same_format = fmt == other
    # bộ đọc DOCX ghi "1." cho mọi mục danh sách
    numbers_lost = not same_format and "docx" in (fmt, other)
    # bản xuất từ Markdown đôi khi còn sót dấu bao code, nên khác định dạng thì bỏ ở cả hai bên
    inline = str if same_format and fmt != "md" else _inline_text
    words: list[str] = []
    paragraph: list[str] = []

    def flush() -> None:
        words.extend(inline("\n".join(paragraph)).split())
        paragraph.clear()

    fence: str | None = None
    item_can_start = True  # số ở đầu dòng bị ngắt giữa câu là dữ liệu, không phải số thứ tự
    last_ordinal, ordinals = 0, {0}
    for line in _UNPRINTABLE.sub(_visible, unicodedata.normalize("NFC", text)).split("\n"):
        stripped = line.strip()
        if fence is not None:
            if len(stripped) >= len(fence) and set(stripped) == {fence[0]}:
                fence = None
            else:
                words += line.split()
            continue
        if opening := _FENCE.match(line):
            flush()
            fence, item_can_start = opening[1], True
            continue
        # dòng kẻ đứng đầu mục trong Markdown là gạch chân của tiêu đề
        underline = fmt == "md" and not words and not paragraph
        if _RULE_LINE.match(line) and (not same_format or underline or "|" in line):
            continue
        if fmt != "pdf" and _TABLE_ROW.match(line):
            flush()
            cells = _CELL_BORDER.split(line.strip())[1:]
            if not cells[-1].strip():  # sau viền phải, không phải ô
                cells.pop()
            for cell in cells:
                texts = inline(cell.replace("\\|", "|")).split()
                # bỏ ô trống thì giá trị chuyển sang cột khác đọc như không đổi
                words += texts or ([EMPTY_CELL] if same_format else [])
            item_can_start = True
            continue
        if not same_format:
            line = _LINE_MARK.sub("", line)
        if item_can_start and (ordinal := _ORDINAL.match(line)):
            number = int(ordinal[1])
            # số nối tiếp danh sách thì vị trí đã nói lên; số khác có thể là dữ liệu ("20. 10. 2026")
            if number == last_ordinal + 1 or (
                numbers_lost and (number == 1 or number - 1 in ordinals)
            ):
                line = line[ordinal.end() :]
            last_ordinal = number
            ordinals.add(number)
        item_can_start = not stripped or stripped.endswith((".", ":", ";", "!", "?"))
        paragraph.append(line)
        if not stripped:
            flush()
    flush()
    return words


def _folded(title: str) -> str:
    return " ".join(diff_tokens(title)).casefold()


def _name(title: str) -> str:
    """Tiêu đề không kèm số mục: thêm hay bỏ một mục làm số của mọi mục sau đổi theo."""
    return _folded(_NUMBER_PREFIX.sub("", title))


def section_key(title: str) -> str:
    number = _NUMBER.match(title)
    return f"n:{number.group(1)}" if number else f"t:{_folded(title)}"


def _without_title(text: str, title: str) -> str:
    first, _, rest = text.partition("\n")
    return rest.strip() if first.strip().strip("#").strip() == title else text


def to_sections(pages: Sequence[KbPage], limits: ReaderLimits) -> list[DiffSection]:
    """Mỗi mục là một chuỗi đơn vị liên tiếp cùng `section_path`.

    Khoá lấy từ tiêu đề cuối của đường dẫn: tiêu đề của cả tài liệu mang số phiên bản nên khoá theo
    cả đường dẫn sẽ đổi ở mọi mục. Trang PDF được nối lại rồi tách theo tiêu đề `read_pdf` đã ghi.
    """
    units: list[tuple[tuple[str, ...], str]]
    if pages and pages[0].ref.startswith("p"):
        joined = "\n\n".join(p.text for p in pages)
        units = [(u.section_path, u.text) for u in split_markdown(joined, limits).units]
    else:
        units = [(p.section_path, p.text) for p in pages]
    sections: list[DiffSection] = []
    for path, group in groupby(units, key=lambda unit: unit[0]):
        text = "\n\n".join(text for _, text in group)
        if path:
            title = path[-1]
            parent = _name(path[-2]) if len(path) > 1 else ""
            sections.append(
                DiffSection(section_key(title), title, _without_title(text, title), parent)
            )
        else:
            sections.append(DiffSection(PREFACE_KEY, PREFACE_TITLE, text))
    return sections


class _BudgetSpent(Exception):
    pass


class _Matcher(SequenceMatcher):
    """`SequenceMatcher` dừng được: thời gian của nó tăng bậc ba khi một từ lặp xen giữa chỗ đổi."""

    left = 0

    def charge(self, steps: int) -> None:
        if steps > self.left:
            raise _BudgetSpent
        self.left -= steps

    def find_longest_match(self, alo=0, ahi=None, blo=0, bhi=None):
        self.charge(sum(1 + len(self.b2j.get(item, ())) for item in self.a[alo:ahi]))
        return super().find_longest_match(alo, ahi, blo, bhi)


MATCH_LEVELS = 6


def _match_keys(section: DiffSection, words: list[str]) -> list[Hashable | None]:
    """Khoá ghép cặp của một mục, từ chắc nhất đến yếu nhất; `None` là không ghép bằng khoá đó.

    Tên đứng trước số: thêm một mục ở giữa thì số của mọi mục sau trỏ sang mục khác.
    """
    name, parent = _name(section.title), section.parent
    number = section.key if section.key.startswith("n:") else None
    by_name: list[Hashable | None] = [None] * (MATCH_LEVELS - 1)
    if name:
        by_name = [
            (parent, name, tuple(words)),
            (parent, number, name),
            (parent, name),
            (number, name),
            name,
        ]
    return [*by_name, number]


def _pair_close_titles(
    old: dict[int, str], new: dict[int, str], pairs: dict[int, int], cutoff: float
) -> None:
    left = MAX_TITLE_PAIRS
    for j, title in new.items():
        matcher = _Matcher(None, "", title[:MATCHED_TITLE_CHARS], autojunk=False)
        matcher.left = left
        best, best_ratio = None, 0.0
        try:
            for i, candidate in old.items():
                if i in pairs:
                    continue
                matcher.set_seq1(candidate[:MATCHED_TITLE_CHARS])
                matcher.charge(len(matcher.a) + len(matcher.b))
                least = max(cutoff, best_ratio)
                if matcher.real_quick_ratio() < least or matcher.quick_ratio() < least:
                    continue
                ratio = matcher.ratio()
                if ratio >= cutoff and ratio > best_ratio:
                    best, best_ratio = i, ratio
        except _BudgetSpent:
            return  # các mục còn lại là thêm và bỏ
        left = matcher.left
        if best is not None:
            pairs[best] = j


def _align(
    old: list[DiffSection],
    new: list[DiffSection],
    old_words: list[list[str]],
    new_words: list[list[str]],
    title_cutoff: float,
) -> dict[int, int]:
    """Cặp `chỉ số cũ → chỉ số mới`: qua từng khoá (theo thứ tự khi lặp), rồi tiêu đề gần giống."""
    old_keys = [_match_keys(s, w) for s, w in zip(old, old_words, strict=True)]
    new_keys = [_match_keys(s, w) for s, w in zip(new, new_words, strict=True)]
    pairs: dict[int, int] = {}
    unmatched = list(range(len(new)))
    for level in range(MATCH_LEVELS):
        waiting: defaultdict[Hashable, list[int]] = defaultdict(list)
        for i, keys in enumerate(old_keys):
            if i not in pairs and keys[level] is not None:
                waiting[keys[level]].append(i)
        left_over = []
        for j in unmatched:
            if same := waiting.get(new_keys[j][level]):
                pairs[same.pop(0)] = j
            else:
                left_over.append(j)
        unmatched = left_over
    _pair_close_titles(
        {i: _name(s.title) for i, s in enumerate(old) if i not in pairs and s.key != PREFACE_KEY},
        {j: _name(new[j].title) for j in unmatched if new[j].key != PREFACE_KEY},
        pairs,
        title_cutoff,
    )
    return pairs


def _title_as_text(section: DiffSection) -> DiffSection:
    return DiffSection(PREFACE_KEY, PREFACE_TITLE, f"{section.title}\n{section.text}")


def _unify_document_title(
    old: list[DiffSection], new: list[DiffSection]
) -> tuple[list[DiffSection], list[DiffSection]]:
    """PDF, TXT không đánh dấu tên tài liệu nên nó nằm trong phần đầu; MD, DOCX thì là tiêu đề."""
    if not old or not new:
        return old, new
    kinds = (old[0].key == PREFACE_KEY, new[0].key == PREFACE_KEY)
    if kinds == (True, False) and new[0].key.startswith("t:"):
        return old, [_title_as_text(new[0]), *new[1:]]
    if kinds == (False, True) and old[0].key.startswith("t:"):
        return [_title_as_text(old[0]), *old[1:]], new
    return old, new


def _word_ops(old: list[str], new: list[str], max_steps: int) -> tuple[list[DiffOp], int]:
    """Các đoạn khác nhau và số bước đã dùng; hết `max_steps` thì thay cả mục."""
    if old == new:
        return [], 0
    if not old:
        return [DiffOp("insert", "", " ".join(new))], 0
    if not new:
        return [DiffOp("delete", " ".join(old), "")], 0
    matcher = _Matcher(None, old, new, autojunk=False)
    matcher.left = max_steps
    try:
        codes = matcher.get_opcodes()
    except _BudgetSpent:
        return [DiffOp("replace", " ".join(old), " ".join(new))], max_steps - matcher.left
    ops: list[DiffOp] = []
    for index, (tag, i1, i2, j1, j2) in enumerate(codes):
        if tag == "equal":
            text = _context(old[i1:i2], first=index == 0, last=index == len(codes) - 1)
            ops.append(DiffOp("equal", text, text))
        else:
            ops.append(DiffOp(tag, " ".join(old[i1:i2]), " ".join(new[j1:j2])))
    return ops, max_steps - matcher.left


def _context(words: list[str], *, first: bool, last: bool) -> str:
    """Giữ vài từ sát đoạn khác ở mỗi phía, phần ở giữa thay bằng dấu ba chấm."""
    head = 0 if first else CONTEXT_WORDS
    tail = 0 if last else CONTEXT_WORDS
    if len(words) <= head + tail:
        return " ".join(words)
    return " ".join([*words[:head], ELLIPSIS, *words[len(words) - tail :]])


def shorten(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    # cắt ở ranh giới từ: nửa con số là một con số sai
    head = text[: max(0, max_chars - 1)].rpartition(" ")[0]
    return head + ELLIPSIS if head else ""


def _cut(text: str | None) -> str | None:
    if text is None or len(text) <= MAX_TITLE_CHARS:
        return text
    return shorten(text, MAX_TITLE_CHARS) or text[:MAX_TITLE_CHARS]


def _fit(ops: list[DiffOp], max_chars: int) -> tuple[tuple[DiffOp, ...], bool]:
    """Các đoạn đầu vừa `max_chars` ký tự (tính cả hai bên), kèm cờ đã cắt."""
    kept: list[DiffOp] = []
    left = max_chars
    for op in ops:
        size = len(op.old) + len(op.new)
        if size > left:
            old = shorten(op.old, max(left // 2, left - len(op.new)))
            new = shorten(op.new, left - len(old))
            # mất hẳn một bên thì `replace` đọc thành thêm hoặc xoá: bỏ cả đoạn
            if bool(old) == bool(op.old) and bool(new) == bool(op.new):
                kept.append(DiffOp(op.tag, old, new))
            return tuple(kept), True
        kept.append(op)
        left -= size
    return tuple(kept), False


def diff_versions(
    old_pages: Sequence[KbPage],
    new_pages: Sequence[KbPage],
    *,
    old_format: str,
    new_format: str,
    limits: ReaderLimits,
    title_cutoff: float,
    max_sections: int,
    max_section_chars: int,
) -> VersionDiff:
    """Các mục khác nhau theo thứ tự bản mới; mục bị bỏ đứng sau mục trước nó ở bản cũ."""
    old, new = _unify_document_title(to_sections(old_pages, limits), to_sections(new_pages, limits))
    old_words = [diff_tokens(s.text, old_format, new_format) for s in old]
    new_words = [diff_tokens(s.text, new_format, old_format) for s in new]
    pairs = _align(old, new, old_words, new_words, title_cutoff)
    old_of = {j: i for i, j in pairs.items()}
    order: list[tuple[int | None, int | None]] = [(old_of.get(j), j) for j in range(len(new))]
    for i in range(len(old)):
        if i not in pairs:
            before_it = next((at for at, (o, _) in enumerate(order) if o == i - 1), -1) if i else -1
            order.insert(before_it + 1, (i, None))

    def same_heading(was: DiffSection, now: DiffSection) -> bool:
        return was.key == now.key and (
            diff_tokens(was.title, old_format, new_format)
            == diff_tokens(now.title, new_format, old_format)
        )

    edited: list[tuple[int | None, int | None]] = []
    retitled: list[tuple[int | None, int | None]] = []  # chữ giữ nguyên, chỉ đổi số hoặc tên
    for i, j in order:
        if i is None or j is None or old_words[i] != new_words[j]:
            edited.append((i, j))
        elif not same_heading(old[i], new[j]):
            retitled.append((i, j))
    unchanged = len(order) - len(edited) - len(retitled)
    # thêm một mục ở đầu đề làm mọi mục sau đổi số: các mục đó không được chiếm chỗ của mục đổi chữ
    chosen = set([*edited, *retitled][:max_sections])
    truncated = len(edited) + len(retitled) > max_sections

    changed: list[SectionChange] = []
    steps_left = MAX_TOTAL_WORD_PAIRS
    for i, j in order:
        if (i, j) not in chosen:
            continue
        was = old[i] if i is not None else None
        now = new[j] if j is not None else None
        ops, used = _word_ops(
            old_words[i] if i is not None else [],
            new_words[j] if j is not None else [],
            min(MAX_WORD_PAIRS, steps_left),
        )
        steps_left -= used
        kept, cut = _fit(ops, max_section_chars)
        texts = [was.key, was.title] if was else []
        texts += [now.key, now.title] if now else []
        cut = cut or any(len(text) > MAX_TITLE_CHARS for text in texts)
        truncated = truncated or cut
        changed.append(
            SectionChange(
                status="removed" if now is None else "added" if was is None else "changed",
                old_key=_cut(was.key) if was else None,
                new_key=_cut(now.key) if now else None,
                old_title=_cut(was.title) if was else None,
                new_title=_cut(now.title) if now else None,
                ops=kept,
                truncated=cut,
            )
        )
    return VersionDiff(tuple(changed), unchanged, truncated)
