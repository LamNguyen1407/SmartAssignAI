import hashlib
import json
from pathlib import Path

from docx import Document
from pypdf import PdfReader

SAMPLE = Path(__file__).resolve().parents[2] / "evaluation" / "fixtures" / "sample-spec"
REGENERATE = "chạy lại ai/scripts/export_sample_spec.py (xem README của đề mẫu)"


def load_exports() -> dict:
    return json.loads((SAMPLE / "exports.json").read_text(encoding="utf-8"))


def test_exports_match_current_spec_md():
    digest = hashlib.sha256((SAMPLE / "spec.md").read_bytes()).hexdigest()
    assert load_exports()["sourceSha256"] == digest, REGENERATE


def test_txt_has_no_markdown_headings_or_fences_outside_code():
    lines = (SAMPLE / "spec.txt").read_text(encoding="utf-8").split("\n")
    for line in lines:
        indented = line.startswith("    ")
        assert indented or not line.startswith("#"), line
        assert not line.startswith("```"), line


def test_docx_opens_and_has_heading_styles():
    document = Document(str(SAMPLE / "spec.docx"))
    assert any(p.style.name.startswith("Heading") for p in document.paragraphs)


def test_pdf_page_count_matches_exports():
    reader = PdfReader(str(SAMPLE / "spec.pdf"))
    assert len(reader.pages) == load_exports()["pdfPages"]
