"""Bộ đọc DOCX: đổi sang Markdown rồi đi qua bộ tách chung `split_markdown`."""

import io
import re
import struct
import zipfile
import zlib

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

from pipelines.readers.markdown import split_markdown
from pipelines.readers.types import ReaderError, ReaderLimits, ReadResult, ReadWarning

_MONO_FONTS = {
    "Courier New",
    "Consolas",
    "Courier",
    "Menlo",
    "Monaco",
    "Cascadia Code",
    "Source Code Pro",
}
_INFLATE_STEP = 64 * 1024


def check_docx_zip(data: bytes, limits: ReaderLimits) -> None:
    """Chặn zip bomb và gói hỏng trước khi python-docx đọc (spike ai-docs D6/K3).

    Kích thước khai báo có thể nói dối và `zipfile` giải nén cả entry vào RAM trước khi cắt, nên
    tự inflate từng khúc 64 KiB và dừng ngay khi vượt kích thước khai báo.
    """
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        infos = z.infolist()
        if "word/document.xml" not in z.namelist():
            raise ReaderError("parse_failed", "no document.xml")
        total = sum(i.file_size for i in infos)
        if len(infos) > limits.docx_max_entries or total > limits.docx_max_uncompressed_bytes:
            raise ReaderError("limit_exceeded", "docx size")
        for info in infos:
            if info.flag_bits & 0x1 or info.compress_type not in (
                zipfile.ZIP_STORED,
                zipfile.ZIP_DEFLATED,
            ):
                raise ReaderError("parse_failed", "unsupported zip entry")
            name_len, extra_len = struct.unpack_from("<HH", data, info.header_offset + 26)
            start = info.header_offset + 30 + name_len + extra_len
            raw = data[start : start + info.compress_size]
            if info.compress_type == zipfile.ZIP_STORED:
                actual = len(raw)
            else:
                inflater, actual, pending = zlib.decompressobj(-15), 0, raw
                while True:
                    out = inflater.decompress(pending, _INFLATE_STEP)
                    actual += len(out)
                    if actual > info.file_size:
                        raise ReaderError("limit_exceeded", "docx entry size")
                    pending = inflater.unconsumed_tail
                    if inflater.eof or (not pending and not out):
                        break
            if actual != info.file_size:
                raise ReaderError("parse_failed", "entry size mismatch")
    except ReaderError:
        raise
    except (zipfile.BadZipFile, struct.error, zlib.error) as err:
        raise ReaderError("parse_failed", type(err).__name__) from err


def _heading_level(paragraph: Paragraph) -> int | None:
    """Số `#` của tiêu đề: Title = 1, Heading N = N + 1; theo style, id style, rồi outline level."""
    style = paragraph.style
    name = (style.name if style is not None else "") or ""
    if name == "Title":
        return 1
    if match := re.fullmatch(r"Heading ([1-9])", name):
        return int(match[1]) + 1
    if style is not None and (match := re.fullmatch(r"Heading([1-9])", style.style_id or "")):
        return int(match[1]) + 1
    element = None
    properties = paragraph._p.pPr
    if properties is not None:
        element = properties.find(qn("w:outlineLvl"))
    current = style
    while element is None and current is not None:
        properties = current.element.pPr
        if properties is not None:
            element = properties.find(qn("w:outlineLvl"))
        current = current.base_style
    value = int(element.get(qn("w:val"))) if element is not None else 9
    return value + 2 if value < 9 else None


def _run_font(run, paragraph_style) -> str | None:
    name = run.font.name
    properties = run._r.rPr
    if name is None and properties is not None and properties.rFonts is not None:
        name = properties.rFonts.get(qn("w:hAnsi"))
    style = paragraph_style
    while name is None and style is not None:
        name = style.font.name
        style = style.base_style
    return name


def _is_code(paragraph: Paragraph) -> bool:
    style_name = (paragraph.style.name if paragraph.style is not None else "") or ""
    runs = [r for r in paragraph.runs if r.text.strip()]
    if runs and all(_run_font(r, paragraph.style) in _MONO_FONTS for r in runs):
        return True
    return "Code" in style_name and bool(paragraph.text.strip())


def _list_prefix(paragraph: Paragraph) -> str | None:
    style_name = (paragraph.style.name if paragraph.style is not None else "") or ""
    properties = paragraph._p.pPr
    num_pr = properties.numPr if properties is not None else None
    if not style_name.startswith(("List Bullet", "List Number")) and num_pr is None:
        return None
    depth = 0
    if num_pr is not None and num_pr.ilvl is not None:
        depth = num_pr.ilvl.val
    elif style_name[-1:].isdigit():
        depth = int(style_name[-1]) - 1
    marker = "1." if "Number" in style_name else "-"
    return "  " * min(depth, 1) + marker + " "


def _table_markdown(table: Table) -> str:
    rows: list[list[str]] = []
    for row in table.rows:
        cells, previous = [], None
        for cell in row.cells:
            if cell._tc is previous:  # ô gộp ngang trả về cùng một ô nhiều lần
                continue
            previous = cell._tc
            cells.append(cell.text.replace("|", r"\|").replace("\n", " ").strip())
        rows.append(cells)
    if not rows:
        return ""
    width = max(len(r) for r in rows)
    lines = ["| " + " | ".join(r + [""] * (width - len(r))) + " |" for r in rows]
    lines.insert(1, "|" + "---|" * width)
    return "\n".join(lines)


def docx_to_markdown(data: bytes, limits: ReaderLimits) -> tuple[str, list[ReadWarning]]:
    check_docx_zip(data, limits)
    try:
        document = Document(io.BytesIO(data))
    except MemoryError as err:
        raise ReaderError("limit_exceeded", "memory") from err
    except Exception as err:
        raise ReaderError("parse_failed", type(err).__name__) from err

    blocks: list[str] = []
    code: list[str] = []
    pending_blank = 0
    previous_item = False

    def flush_code() -> None:
        nonlocal pending_blank
        if code:
            body = "\n".join(code)
            fence = "~~~~" if "```" in body else "```"
            blocks.append(f"{fence}\n{body}\n{fence}")
            code.clear()
        pending_blank = 0

    try:
        for item in document.iter_inner_content():
            if isinstance(item, Table):
                flush_code()
                table = _table_markdown(item)
                if table:
                    blocks.append(table)
                previous_item = False
                continue
            text = item.text
            if _is_code(item):
                code.extend([""] * pending_blank)
                pending_blank = 0
                code.extend(text.split("\n"))
                previous_item = False
                continue
            if not text.strip():
                if code:
                    pending_blank += 1
                continue
            flush_code()
            level = _heading_level(item)
            prefix = _list_prefix(item)
            if level is not None:
                blocks.append("#" * level + " " + " ".join(text.split()))
                previous_item = False
            elif prefix is not None:
                line = prefix + text.strip()
                if previous_item:
                    blocks[-1] += "\n" + line
                else:
                    blocks.append(line)
                previous_item = True
            else:
                blocks.append(text.strip())
                previous_item = False
        flush_code()
        images = len(document.element.body.xpath(".//w:drawing | .//w:pict"))
    except ReaderError:
        raise
    except MemoryError as err:
        raise ReaderError("limit_exceeded", "memory") from err
    except Exception as err:
        raise ReaderError("parse_failed", type(err).__name__) from err

    warnings = [ReadWarning("images_skipped", images)] if images else []
    return "\n\n".join(blocks), warnings


def read_docx(data: bytes, limits: ReaderLimits) -> ReadResult:
    markdown, warnings = docx_to_markdown(data, limits)
    result = split_markdown(markdown, limits)
    return ReadResult(units=result.units, warnings=result.warnings + tuple(warnings))
