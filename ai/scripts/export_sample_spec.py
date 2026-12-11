"""Xuất đề mẫu `spec.md` ra PDF, DOCX và TXT để kiểm bộ đọc.

Không có `--check`: ghi `spec.pdf`, `spec.docx`, `spec.txt`, `exports.json` vào thư mục đề mẫu.
Có `--check`: sinh vào thư mục tạm rồi so với bản đã commit; lệch thì in tên file và thoát 1.
Chỉ hiểu các cấu trúc Markdown có trong `spec.md` (tiêu đề ATX, đoạn, danh sách, bảng pipe,
khối rào, `**đậm**`, `*nghiêng*`, `` `code` ``); cú pháp lạ thì thoát với lỗi kèm số dòng.
"""

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
import tempfile
from dataclasses import dataclass, field
from importlib import metadata
from pathlib import Path
from xml.sax.saxutils import escape

SAMPLE_DIR = Path(__file__).resolve().parents[1] / "evaluation" / "fixtures" / "sample-spec"
FIXED_TIME = dt.datetime(2026, 9, 21, 0, 0, 0)

_ATX = re.compile(r"^(#{1,6})\s+(\S.*)$")
_FENCE_OPEN = re.compile(r"^```(\w*)\s*$")
_LIST = re.compile(r"^(\s*)([-*+]|\d+\.)\s+(\S.*)$")
_SEPARATOR = re.compile(r"^\|?\s*:?-{3,}")
_UNSUPPORTED_LINE = re.compile(r"^(>|<|!\[|={3,}\s*$|-{3,}\s*$|\s*\[[^\]]+\]:)")
_INLINE = re.compile(r"(\*\*.+?\*\*|`[^`]+`|\*[^*\s](?:[^*]*[^*\s])?\*)")


class SpecSyntaxError(Exception):
    pass


@dataclass
class Block:
    kind: str  # heading | para | item | table | code
    text: str = ""
    level: int = 0
    ordered: bool = False
    number: str = ""
    depth: int = 0
    rows: list[list[str]] = field(default_factory=list)
    lines: list[str] = field(default_factory=list)


def parse_markdown(text: str) -> list[Block]:
    lines = text.split("\n")
    blocks: list[Block] = []
    index = 0

    def fail(number: int, why: str) -> SpecSyntaxError:
        return SpecSyntaxError(f"spec.md:{number}: {why}")

    while index < len(lines):
        line = lines[index]
        number = index + 1
        if not line.strip():
            index += 1
            continue
        fence = _FENCE_OPEN.match(line)
        if fence:
            body: list[str] = []
            index += 1
            while index < len(lines) and lines[index].rstrip() != "```":
                body.append(lines[index])
                index += 1
            if index >= len(lines):
                raise fail(number, "khối rào không đóng")
            blocks.append(Block("code", lines=body))
            index += 1
            continue
        if line.startswith(("```", "~~~")):
            raise fail(number, "kiểu khối rào không hỗ trợ")
        if _UNSUPPORTED_LINE.match(line):
            raise fail(number, f"cú pháp không hỗ trợ: {line[:30]!r}")
        heading = _ATX.match(line)
        if heading:
            blocks.append(Block("heading", text=heading.group(2).strip(), level=len(heading[1])))
            index += 1
            continue
        if line.startswith("|"):
            rows: list[list[str]] = []
            while index < len(lines) and lines[index].startswith("|"):
                row = lines[index]
                if "\\|" in row:
                    raise fail(index + 1, "ô bảng có `\\|` không hỗ trợ")
                if not _SEPARATOR.match(row):
                    cells = [c.strip() for c in row.strip().strip("|").split("|")]
                    rows.append(cells)
                index += 1
            blocks.append(Block("table", rows=rows))
            continue
        item = _LIST.match(line)
        if item:
            marker = item.group(2)
            blocks.append(
                Block(
                    "item",
                    text=item.group(3).strip(),
                    ordered=marker[0].isdigit(),
                    number=marker if marker[0].isdigit() else "",
                    depth=1 if item.group(1) else 0,
                )
            )
            index += 1
            continue
        paragraph = [line.strip()]
        index += 1
        while (
            index < len(lines)
            and lines[index].strip()
            and not _ATX.match(lines[index])
            and not _FENCE_OPEN.match(lines[index])
            and not lines[index].startswith("|")
            and not _LIST.match(lines[index])
        ):
            if _UNSUPPORTED_LINE.match(lines[index]):
                raise fail(index + 1, "cú pháp không hỗ trợ")
            paragraph.append(lines[index].strip())
            index += 1
        blocks.append(Block("para", text=" ".join(paragraph)))
    for block in blocks:
        for candidate in [block.text, *[c for r in block.rows for c in r]]:
            if "](" in candidate or "<br" in candidate:
                raise SpecSyntaxError(f"liên kết hoặc HTML không hỗ trợ: {candidate[:40]!r}")
    return blocks


def inline_runs(text: str) -> list[tuple[str, bool, bool]]:
    """Trả về danh sách `(chữ, đậm, nghiêng)`; code inline thành chữ thường."""
    runs: list[tuple[str, bool, bool]] = []
    position = 0
    for match in _INLINE.finditer(text):
        if match.start() > position:
            runs.append((text[position : match.start()], False, False))
        token = match.group(0)
        if token.startswith("**"):
            runs.append((token[2:-2], True, False))
        elif token.startswith("`"):
            runs.append((token[1:-1], False, False))
        else:
            runs.append((token[1:-1], False, True))
        position = match.end()
    if position < len(text):
        runs.append((text[position:], False, False))
    return runs


def plain(text: str) -> str:
    return "".join(run for run, _, _ in inline_runs(text))


def write_txt(blocks: list[Block], path: Path) -> None:
    out: list[str] = []
    previous = ""
    for block in blocks:
        if block.kind in ("heading", "para"):
            chunk = [plain(block.text)]
        elif block.kind == "item":
            indent = "  " if block.depth else ""
            chunk = [f"{indent}{block.number or '-'} {plain(block.text)}"]
        elif block.kind == "table":
            chunk = ["| " + " | ".join(plain(c) for c in row) + " |" for row in block.rows]
        else:
            chunk = [("    " + line).rstrip() for line in block.lines]
        joins_list = block.kind == "item" and previous == "item"
        if out and not joins_list:
            out.append("")
        out.extend(chunk)
        previous = block.kind
    path.write_text("\n".join(out) + "\n", encoding="utf-8")


def write_docx(blocks: list[Block], path: Path) -> None:
    from docx import Document

    document = Document()
    document.core_properties.created = FIXED_TIME
    document.core_properties.modified = FIXED_TIME
    document.core_properties.author = "SmartAssignAI"
    available = {s.name for s in document.styles}

    def style_for(block: Block) -> str:
        base = "List Number" if block.ordered else "List Bullet"
        name = f"{base} 2" if block.depth else base
        if name not in available:
            raise SpecSyntaxError(f"template DOCX thiếu style {name!r}")
        return name

    def add_runs(paragraph, text: str) -> None:
        for chunk, bold, italic in inline_runs(text):
            run = paragraph.add_run(chunk)
            run.bold = bold or None
            run.italic = italic or None

    for block in blocks:
        if block.kind == "heading":
            document.add_heading(plain(block.text), block.level - 1)
        elif block.kind == "para":
            add_runs(document.add_paragraph(), block.text)
        elif block.kind == "item":
            add_runs(document.add_paragraph(style=style_for(block)), block.text)
        elif block.kind == "table":
            columns = max(len(r) for r in block.rows)
            table = document.add_table(rows=len(block.rows), cols=columns)
            table.style = "Table Grid"
            for r, row in enumerate(block.rows):
                for c, cell in enumerate(row):
                    table.cell(r, c).text = plain(cell)
        else:
            for line in block.lines:
                paragraph = document.add_paragraph()
                run = paragraph.add_run(line)
                run.font.name = "Courier New"
    document.save(str(path))


def write_pdf(blocks: list[Block], path: Path, font: str, mono_font: str | None) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import cm
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Paragraph, Preformatted, SimpleDocTemplate, Spacer

    sans = Path(font)
    pdfmetrics.registerFont(TTFont("DV", str(sans)))
    pdfmetrics.registerFont(TTFont("DVB", str(sans.with_name(sans.stem + "-Bold.ttf"))))
    pdfmetrics.registerFontFamily("DV", normal="DV", bold="DVB", italic="DV", boldItalic="DVB")
    if mono_font:
        pdfmetrics.registerFont(TTFont("DVM", mono_font))

    def mono_covers(line: str) -> bool:
        if not mono_font:
            return False
        glyphs = pdfmetrics.getFont("DVM").face.charToGlyph
        return all(ord(ch) in glyphs for ch in line)

    body = ParagraphStyle("body", fontName="DV", fontSize=10, leading=13.5, spaceAfter=5)
    item = ParagraphStyle("item", parent=body, spaceAfter=2)
    cell = ParagraphStyle("row", parent=body, spaceAfter=1)
    heads = {
        level: ParagraphStyle(
            f"h{level}",
            parent=body,
            fontName="DVB",
            fontSize=size,
            leading=size + 4,
            spaceBefore=8,
            spaceAfter=5,
        )
        for level, size in {1: 18, 2: 14, 3: 12, 4: 11, 5: 10, 6: 10}.items()
    }
    code_size = 8
    code_styles = {
        name: ParagraphStyle(
            f"code-{name}", fontName=name, fontSize=code_size, leading=code_size + 3
        )
        for name in ("DV", "DVM")
        if name == "DV" or mono_font
    }

    def markup(text: str) -> str:
        parts = []
        for chunk, bold, _italic in inline_runs(text):
            safe = escape(chunk)
            parts.append(f"<b>{safe}</b>" if bold else safe)
        return "".join(parts)

    story: list = []
    for block in blocks:
        if block.kind == "heading":
            story.append(Paragraph(escape(plain(block.text)), heads[block.level]))
        elif block.kind == "para":
            story.append(Paragraph(markup(block.text), body))
        elif block.kind == "item":
            bullet = block.number if block.ordered else "•"
            style = ParagraphStyle(
                "i",
                parent=item,
                leftIndent=18 + 14 * block.depth,
                bulletIndent=4 + 14 * block.depth,
            )
            story.append(Paragraph(markup(block.text), style, bulletText=bullet))
        elif block.kind == "table":
            for r, row in enumerate(block.rows):
                text = "  ".join(escape(plain(c)) for c in row)
                story.append(Paragraph(f"<b>{text}</b>" if r == 0 else text, cell))
            story.append(Spacer(1, 5))
        else:
            for line in block.lines:
                if not line.strip():
                    story.append(Spacer(1, code_size + 3))
                    continue
                name = "DVM" if mono_covers(line) else "DV"
                story.append(Preformatted(line, code_styles[name]))
            story.append(Spacer(1, 6))

    doc = SimpleDocTemplate(
        str(path),
        pagesize=A4,
        leftMargin=1.8 * cm,
        rightMargin=1.8 * cm,
        topMargin=2 * cm,
        bottomMargin=2 * cm,
        title="Đề mẫu sample-ktlt-01",
        author="SmartAssignAI",
        invariant=1,
    )
    doc.build(story)


def pdf_page_texts(path: Path) -> list[str]:
    from pypdf import PdfReader

    return [page.extract_text() or "" for page in PdfReader(str(path)).pages]


def docx_signature(path: Path) -> list[tuple[str, str]]:
    from docx import Document

    document = Document(str(path))
    signature = [(p.style.name, p.text) for p in document.paragraphs]
    for table in document.tables:
        signature.extend(("cell", c.text) for row in table.rows for c in row.cells)
    return signature


def generate(out_dir: Path, font: str, mono_font: str | None) -> None:
    source = SAMPLE_DIR / "spec.md"
    blocks = parse_markdown(source.read_bytes().decode("utf-8"))
    write_txt(blocks, out_dir / "spec.txt")
    write_docx(blocks, out_dir / "spec.docx")
    write_pdf(blocks, out_dir / "spec.pdf", font, mono_font)
    exports = {
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "pdfPages": len(pdf_page_texts(out_dir / "spec.pdf")),
        "font": "DejaVu Sans",
        "tools": {
            "reportlab": metadata.version("reportlab"),
            "python-docx": metadata.version("python-docx"),
        },
    }
    (out_dir / "exports.json").write_text(
        json.dumps(exports, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def first_mismatch(fresh: Path, committed: Path) -> str | None:
    if (fresh / "spec.txt").read_bytes() != (committed / "spec.txt").read_bytes():
        return "spec.txt"
    if docx_signature(fresh / "spec.docx") != docx_signature(committed / "spec.docx"):
        return "spec.docx"
    if pdf_page_texts(fresh / "spec.pdf") != pdf_page_texts(committed / "spec.pdf"):
        return "spec.pdf"
    new = json.loads((fresh / "exports.json").read_text(encoding="utf-8"))
    old = json.loads((committed / "exports.json").read_text(encoding="utf-8"))
    if (new["sourceSha256"], new["pdfPages"]) != (old["sourceSha256"], old["pdfPages"]):
        return "exports.json"
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--font", required=True, help="DejaVuSans.ttf (cần cả *-Bold.ttf cạnh nó)")
    parser.add_argument("--mono-font", help="font monospace; dòng code thiếu glyph thì dùng --font")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.check:
            with tempfile.TemporaryDirectory() as tmp:
                generate(Path(tmp), args.font, args.mono_font)
                bad = first_mismatch(Path(tmp), SAMPLE_DIR)
            if bad:
                print(f"lệch: {bad}", file=sys.stderr)
                return 1
            return 0
        generate(SAMPLE_DIR, args.font, args.mono_font)
    except SpecSyntaxError as err:
        print(err, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
