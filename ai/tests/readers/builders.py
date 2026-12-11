"""Dựng PDF và DOCX nhỏ cho test bộ đọc (chữ ASCII khi dùng font Helvetica)."""

import io
import zlib

from docx import Document
from pypdf import PdfReader, PdfWriter
from reportlab.pdfgen import canvas


def make_pdf(
    pages: list[list[str]],
    *,
    user_password: str | None = None,
    owner_password: str | None = None,
    algorithm: str = "AES-256",
) -> bytes:
    """Mỗi trang là danh sách dòng; trang không có dòng nào thì trắng (không có lớp chữ)."""
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=(595, 842))
    pdf.setFont("Helvetica", 11)
    for lines in pages:
        y = 800
        for line in lines:
            pdf.drawString(50, y, line)
            y -= 16
        pdf.showPage()
    pdf.save()
    if user_password is None and owner_password is None:
        return buffer.getvalue()

    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(buffer.getvalue())))
    writer.encrypt(
        user_password=user_password or "",
        owner_password=owner_password,
        algorithm=algorithm,
    )
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def make_flate_bomb_pdf(decompressed_bytes: int) -> bytes:
    """PDF một trang; content stream nén Flate, giải nén ra `decompressed_bytes` byte."""
    unit = b"BT /F1 12 Tf (a) Tj ET\n"
    content = unit * (decompressed_bytes // len(unit) + 1)
    compressed = zlib.compress(content, 9)
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
            b"/Resources << /Font << /F1 5 0 R >> >> >>"
        ),
        b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(compressed)
        + compressed
        + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref_at = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        xref_at,
    )
    return bytes(out)


def make_docx(blocks: list[tuple[str, str]]) -> bytes:
    """`("h1"|"h2"|"p"|"code"|"table", text)`; bảng: các hàng cách nhau `\\n`, ô cách nhau `|`."""
    document = Document()
    for kind, text in blocks:
        if kind == "h1":
            document.add_heading(text, 1)
        elif kind == "h2":
            document.add_heading(text, 2)
        elif kind == "p":
            document.add_paragraph(text)
        elif kind == "code":
            document.add_paragraph().add_run(text).font.name = "Courier New"
        elif kind == "table":
            rows = [row.split("|") for row in text.split("\n")]
            table = document.add_table(rows=len(rows), cols=len(rows[0]))
            for r, row in enumerate(rows):
                for c, cell in enumerate(row):
                    table.cell(r, c).text = cell
        else:
            raise ValueError(kind)
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()
