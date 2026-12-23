"""So hai phiên bản đề theo mục, trên trang đã đọc nên không phụ thuộc định dạng file (spec 8.1)."""

import re
import unicodedata
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher, get_close_matches
from itertools import groupby
from typing import Literal

from pipelines.kb.store import KbPage
from pipelines.readers import ReaderLimits
from pipelines.readers.markdown import split_markdown

MAX_WORD_PAIRS = 25_000_000  # trên mức này so từng từ giữ job quá lâu
CONTEXT_WORDS = 12
PREFACE_KEY = "pre:"
PREFACE_TITLE = "(Phần đầu, không có tiêu đề)"
ELLIPSIS = "…"

_NUMBER = re.compile(r"^\s*(\d+(?:\.\d+)*)")
# dòng chỉ có cú pháp: rào khối code, hàng kẻ của bảng, đường kẻ ngang
_SYNTAX_LINE = re.compile(r"^\s*(?:(?:`{3,}|~{3,})\S*|[\s|:]*[-=]{3,}[\s|:=-]*)$")
# bộ đọc PDF trả dấu đầu dòng của font Symbol thành ký tự điều khiển hoặc vùng dùng riêng
_UNPRINTABLE = re.compile(r"[\x00-\x08\x0e-\x1f\x7f\ue000-\uf8ff]")
# đầu dòng: trích dẫn, tiêu đề, gạch đầu dòng
_LINE_MARK = re.compile(r"^\s*(?:(?:>|#{1,6}|[-*+•])\s+)+")
# số thứ tự của danh sách: bộ đọc DOCX ghi "1." cho mọi mục nên không so được
_ORDINAL = re.compile(r"^\s*\d{1,2}[.)]\s+")
_EMPHASIS = re.compile(r"`|(?<!\w)[*_]+(?=\S)|(?<=\S)[*_]+(?!\w)")


@dataclass(frozen=True)
class DiffSection:
    key: str
    title: str
    text: str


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
            }
            for s in diff.sections
        ],
        "unchangedCount": diff.unchanged_count,
        "truncated": diff.truncated,
    }


def diff_tokens(text: str) -> list[str]:
    """Các từ của văn bản, bỏ cú pháp Markdown để MD, DOCX và PDF cho cùng một dãy."""
    words: list[str] = []
    item_can_start = True  # số ở đầu dòng bị ngắt giữa câu là dữ liệu, không phải số thứ tự
    for line in _UNPRINTABLE.sub(" ", unicodedata.normalize("NFC", text)).split("\n"):
        if _SYNTAX_LINE.match(line):
            continue
        if line.lstrip().startswith("|"):
            line = line.replace("|", " ")
        line = _LINE_MARK.sub("", line)
        if item_can_start:
            line = _ORDINAL.sub("", line)
        item_can_start = not line.strip() or line.rstrip().endswith((".", ":", ";", "!", "?"))
        words += _EMPHASIS.sub("", line).split()
    return words


def _folded(title: str) -> str:
    return " ".join(diff_tokens(title)).casefold()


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
            sections.append(DiffSection(section_key(title), title, _without_title(text, title)))
        else:
            sections.append(DiffSection(PREFACE_KEY, PREFACE_TITLE, text))
    return sections


def _align(old: list[DiffSection], new: list[DiffSection], title_cutoff: float) -> dict[int, int]:
    """Cặp `chỉ số cũ → chỉ số mới`: trùng khoá (theo thứ tự khi lặp), rồi tiêu đề gần giống."""
    waiting: defaultdict[str, list[int]] = defaultdict(list)
    for i, section in enumerate(old):
        waiting[section.key].append(i)
    pairs: dict[int, int] = {}
    unmatched: list[int] = []
    for j, section in enumerate(new):
        if waiting[section.key]:
            pairs[waiting[section.key].pop(0)] = j
        else:
            unmatched.append(j)
    titles = {
        i: _folded(s.title) for i, s in enumerate(old) if i not in pairs and s.key != PREFACE_KEY
    }
    for j in unmatched:
        if new[j].key == PREFACE_KEY:
            continue
        close = get_close_matches(
            _folded(new[j].title), list(titles.values()), n=1, cutoff=title_cutoff
        )
        if close:
            i = next(i for i, title in titles.items() if title == close[0])
            del titles[i]
            pairs[i] = j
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


def _same_heading(was: DiffSection, now: DiffSection) -> bool:
    # `diff_tokens` bỏ số thứ tự đầu dòng, nên mục chỉ đổi số nhận ra ở khoá
    return was.key == now.key and diff_tokens(was.title) == diff_tokens(now.title)


def _word_ops(old: list[str], new: list[str]) -> list[DiffOp]:
    if old == new:
        return []
    if not old:
        return [DiffOp("insert", "", " ".join(new))]
    if not new:
        return [DiffOp("delete", " ".join(old), "")]
    if len(old) * len(new) > MAX_WORD_PAIRS:
        return [DiffOp("replace", " ".join(old), " ".join(new))]
    codes = SequenceMatcher(None, old, new, autojunk=False).get_opcodes()
    ops: list[DiffOp] = []
    for index, (tag, i1, i2, j1, j2) in enumerate(codes):
        if tag == "equal":
            text = _context(old[i1:i2], first=index == 0, last=index == len(codes) - 1)
            ops.append(DiffOp("equal", text, text))
        else:
            ops.append(DiffOp(tag, " ".join(old[i1:i2]), " ".join(new[j1:j2])))
    return ops


def _context(words: list[str], *, first: bool, last: bool) -> str:
    """Giữ vài từ sát đoạn khác ở mỗi phía, phần ở giữa thay bằng dấu ba chấm."""
    head = 0 if first else CONTEXT_WORDS
    tail = 0 if last else CONTEXT_WORDS
    if len(words) <= head + tail:
        return " ".join(words)
    return " ".join([*words[:head], ELLIPSIS, *words[len(words) - tail :]])


def _shorten(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    # cắt ở ranh giới từ: nửa con số là một con số sai
    head = text[: max(0, max_chars - 1)].rpartition(" ")[0]
    return head + ELLIPSIS if head else ""


def _fit(ops: list[DiffOp], max_chars: int) -> tuple[tuple[DiffOp, ...], bool]:
    """Các đoạn đầu vừa `max_chars` ký tự (tính cả hai bên), kèm cờ đã cắt."""
    kept: list[DiffOp] = []
    left = max_chars
    for op in ops:
        size = len(op.old) + len(op.new)
        if size > left:
            old = _shorten(op.old, max(left // 2, left - len(op.new)))
            new = _shorten(op.new, left - len(old))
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
    limits: ReaderLimits,
    title_cutoff: float,
    max_sections: int,
    max_section_chars: int,
) -> VersionDiff:
    """Các mục khác nhau theo thứ tự bản mới; mục bị bỏ đứng sau mục trước nó ở bản cũ."""
    old, new = _unify_document_title(to_sections(old_pages, limits), to_sections(new_pages, limits))
    pairs = _align(old, new, title_cutoff)
    old_of = {j: i for i, j in pairs.items()}
    order: list[tuple[int | None, int | None]] = [(old_of.get(j), j) for j in range(len(new))]
    for i in range(len(old)):
        if i not in pairs:
            before_it = next((at for at, (o, _) in enumerate(order) if o == i - 1), -1) if i else -1
            order.insert(before_it + 1, (i, None))

    changed: list[SectionChange] = []
    unchanged = 0
    truncated = False
    for i, j in order:
        was = old[i] if i is not None else None
        now = new[j] if j is not None else None
        ops = _word_ops(diff_tokens(was.text) if was else [], diff_tokens(now.text) if now else [])
        if was and now and not ops and _same_heading(was, now):
            unchanged += 1
            continue
        if len(changed) == max_sections:
            truncated = True
            continue
        kept, cut = _fit(ops, max_section_chars)
        truncated = truncated or cut
        changed.append(
            SectionChange(
                status="removed" if now is None else "added" if was is None else "changed",
                old_key=was.key if was else None,
                new_key=now.key if now else None,
                old_title=was.title if was else None,
                new_title=now.title if now else None,
                ops=kept,
            )
        )
    return VersionDiff(tuple(changed), unchanged, truncated)
