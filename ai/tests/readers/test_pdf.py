import io
import json
from pathlib import Path

import pytest
from builders import make_flate_bomb_pdf, make_pdf
from pypdf import PdfReader

from pipelines.readers.pdf import read_pdf
from pipelines.readers.types import DEFAULT_LIMITS, ReaderError, ReaderLimits, ReadWarning

SAMPLE = Path(__file__).resolve().parents[2] / "evaluation" / "fixtures" / "sample-spec"

THREE_PAGES = [
    ["1. Gioi thieu", "noi dung mot", "2. Nhiem vu", "noi dung hai"],
    ["2.1. Nhap lieu", "doc du lieu"],
    ["van ban tiep theo cua muc 2.1"],
]


def error_code(data: bytes, limits: ReaderLimits = DEFAULT_LIMITS) -> str:
    with pytest.raises(ReaderError) as err:
        read_pdf(data, limits)
    return err.value.code


def test_builders_produce_expected_pdfs():
    assert len(PdfReader(io.BytesIO(make_pdf(THREE_PAGES))).pages) == 3
    encrypted = PdfReader(io.BytesIO(make_pdf(THREE_PAGES, user_password="pw")))
    assert encrypted.is_encrypted
    assert len(PdfReader(io.BytesIO(make_flate_bomb_pdf(10_000))).pages) == 1


def test_pages_become_units_with_page_numbers():
    result = read_pdf(make_pdf(THREE_PAGES), DEFAULT_LIMITS)
    assert tuple(u.ref for u in result.units) == ("p1", "p2", "p3")
    assert tuple(u.page for u in result.units) == (1, 2, 3)


def test_section_path_follows_numbered_headings_across_pages():
    result = read_pdf(make_pdf(THREE_PAGES), DEFAULT_LIMITS)
    assert result.units[0].section_path == ("1. Gioi thieu",)  # first heading of the page
    assert result.units[1].section_path[-1] == "2.1. Nhap lieu"
    assert result.units[1].section_path == ("2. Nhiem vu", "2.1. Nhap lieu")
    assert result.units[2].section_path == ("2. Nhiem vu", "2.1. Nhap lieu")  # inherited


def test_numbered_heading_lines_become_atx_in_text():
    result = read_pdf(make_pdf(THREE_PAGES), DEFAULT_LIMITS)
    assert "## 2.1. Nhap lieu" in result.units[1].text
    assert "# 1. Gioi thieu" in result.units[0].text


def test_user_password_is_encrypted_error():
    assert error_code(make_pdf(THREE_PAGES, user_password="pw")) == "encrypted"


@pytest.mark.parametrize("algorithm", ["AES-256", "AES-128", "RC4-128"])
def test_owner_only_password_is_readable(algorithm):
    data = make_pdf(THREE_PAGES, owner_password="owner", algorithm=algorithm)
    assert len(read_pdf(data, DEFAULT_LIMITS).units) == 3


def test_all_blank_pages_is_no_text_layer():
    assert error_code(make_pdf([[], []])) == "no_text_layer"


def test_one_blank_page_warns_but_reads():
    result = read_pdf(make_pdf([["1. Mot", "chu"], [], ["van ban"]]), DEFAULT_LIMITS)
    assert ReadWarning("empty_pages", 1) in result.warnings
    assert tuple(u.ref for u in result.units) == ("p1", "p3")


def test_garbage_bytes_is_parse_failed():
    assert error_code(b"this is not a pdf at all") == "parse_failed"


def test_too_many_pages_is_limit_exceeded():
    assert error_code(make_pdf(THREE_PAGES), ReaderLimits(max_units=2)) == "limit_exceeded"


def test_char_budget_stops_extraction():
    pages = [["x" * 40], ["y" * 40], ["z" * 40]]
    assert error_code(make_pdf(pages), ReaderLimits(max_chars=50)) == "limit_exceeded"


def test_sample_spec_pdf_has_one_unit_per_page():
    exports = json.loads((SAMPLE / "exports.json").read_text(encoding="utf-8"))
    result = read_pdf((SAMPLE / "spec.pdf").read_bytes(), DEFAULT_LIMITS)
    assert len(result.units) == exports["pdfPages"]
    assert all(u.page for u in result.units)


def test_unknown_security_handler_is_encrypted_error():
    data = make_pdf(THREE_PAGES, owner_password="owner")
    forged = data.replace(b"/Filter/Standard", b"/Filter/Standarx").replace(
        b"/Filter /Standard", b"/Filter /Standarx"
    )
    assert forged != data
    assert error_code(forged) == "encrypted"


def test_memory_error_inside_pypdf_is_limit_exceeded(monkeypatch):
    def boom(self, *args, **kwargs):
        raise MemoryError

    monkeypatch.setattr("pypdf.PageObject.extract_text", boom)
    with pytest.raises(ReaderError) as err:
        read_pdf(make_pdf(THREE_PAGES), DEFAULT_LIMITS)
    assert (err.value.code, err.value.detail) == ("limit_exceeded", "memory")


def test_memory_error_while_counting_images_is_limit_exceeded(monkeypatch):
    def boom(self):
        raise MemoryError

    monkeypatch.setattr("pypdf.PageObject.images", property(boom))
    with pytest.raises(ReaderError) as err:
        read_pdf(make_pdf(THREE_PAGES), DEFAULT_LIMITS)
    assert (err.value.code, err.value.detail) == ("limit_exceeded", "memory")
