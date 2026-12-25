import io
import multiprocessing
import sys
import time
import zipfile

import pytest
import slow_reader
from builders import make_docx, make_flate_bomb_pdf, make_pdf

from pipelines.readers import (
    ReaderError,
    ReaderLimits,
    read_document,
    read_document_isolated,
)
from pipelines.readers.markdown import split_markdown


def error_of(call) -> ReaderError:
    with pytest.raises(ReaderError) as err:
        call()
    return err.value


def test_markdown_goes_through_split_markdown():
    text = "# T\n\nx\n## A\ny"
    assert read_document("md", text.encode()) == split_markdown(text)


def test_txt_with_bom_is_decoded():
    result = read_document("txt", "﻿1. Mot\nx\n\n2. Hai\ny".encode())
    assert [u.section_path for u in result.units] == [("1. Mot",), ("2. Hai",)]


def test_unknown_format_is_a_programming_error():
    with pytest.raises(ValueError):
        read_document("exe", b"MZ")


def test_non_utf8_text_is_parse_failed():
    assert error_of(lambda: read_document("txt", b"\xff\xfe\x00bad")).code == "parse_failed"


def test_pdf_is_dispatched():
    result = read_document("pdf", make_pdf([["1. Mot", "noi dung"]]))
    assert result.units[0].ref == "p1"


def test_isolated_read_returns_the_same_result():
    data = b"# T\n\nx\n## A\ny"
    assert read_document_isolated("md", data, ReaderLimits()) == read_document("md", data)


def test_timeout_terminates_the_child():
    started = time.monotonic()
    err = error_of(
        lambda: read_document_isolated(
            "md", b"x", ReaderLimits(timeout_s=1), target=slow_reader.sleep_forever
        )
    )
    assert (err.code, err.detail) == ("limit_exceeded", "timeout")
    assert time.monotonic() - started < 3
    assert multiprocessing.active_children() == []


def test_reader_error_keeps_its_code_across_the_process_boundary():
    err = error_of(
        lambda: read_document_isolated(
            "md", b"x", ReaderLimits(), target=slow_reader.raise_encrypted
        )
    )
    assert err.code == "encrypted"


def test_other_exceptions_become_parse_failed_without_message():
    err = error_of(
        lambda: read_document_isolated(
            "md", b"x", ReaderLimits(), target=slow_reader.raise_runtime_error
        )
    )
    assert (err.code, err.detail) == ("parse_failed", "RuntimeError")


def test_child_that_dies_is_parse_failed():
    err = error_of(
        lambda: read_document_isolated("md", b"x", ReaderLimits(), target=slow_reader.exit_hard)
    )
    assert (err.code, err.detail) == ("parse_failed", "reader crashed")


@pytest.mark.skipif(sys.platform != "linux", reason="RLIMIT_AS chỉ đặt trên Linux")
def test_memory_limit_is_limit_exceeded():
    err = error_of(
        lambda: read_document_isolated(
            "md",
            b"x",
            ReaderLimits(max_memory_mb=256, timeout_s=20),
            target=slow_reader.allocate_huge,
        )
    )
    assert err.code == "limit_exceeded"


def test_reader_libraries_are_loaded_before_the_memory_limit_applies():
    # Nạp sau khi đặt trần thì trần thấp chạm ngay lúc nạp, và lỗi tuỳ máy: MemoryError hoặc ImportError.
    err = error_of(
        lambda: read_document_isolated(
            "md", b"x", ReaderLimits(timeout_s=20), target=slow_reader.loaded_reader_libraries
        )
    )
    assert err.detail == "pypdf,docx"


def _docx_with_many_paragraphs(count: int) -> bytes:
    """Thay document.xml của một DOCX nhỏ bằng bản có `count` đoạn (dựng bằng python-docx thì chậm)."""
    source = zipfile.ZipFile(io.BytesIO(make_docx([("p", "x")])))
    paragraph = "<w:p><w:r><w:t>" + "x" * 60 + "</w:t></w:r></w:p>"
    xml = source.read("word/document.xml").decode()
    xml = xml.replace("</w:body>", paragraph * count + "</w:body>")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for info in source.infolist():
            body = xml.encode() if info.filename == "word/document.xml" else source.read(info)
            target.writestr(info.filename, body)
    return out.getvalue()


@pytest.mark.skipif(sys.platform != "linux", reason="RLIMIT_AS chỉ đặt trên Linux")
# Đo trên Linux arm64: tiến trình con đã nạp thư viện chiếm 78 MB. PDF cần 221 MB để giải nén, nên trần
# 150 MB bị vượt trong lúc pypdf đang đọc. Trần của DOCX thấp hơn mức nền: mọi lần cấp phát lúc đọc đều hỏng.
@pytest.mark.parametrize(("fmt", "max_memory_mb"), [("pdf", 150), ("docx", 70)])
def test_memory_limit_reached_inside_real_reader_is_limit_exceeded(fmt, max_memory_mb):
    if fmt == "pdf":
        data = make_flate_bomb_pdf(200 * 1024**2)
    else:
        data = _docx_with_many_paragraphs(20_000)
    err = error_of(
        lambda: read_document_isolated(
            fmt, data, ReaderLimits(max_memory_mb=max_memory_mb, timeout_s=60)
        )
    )
    assert (err.code, err.detail) == ("limit_exceeded", "memory")


def test_flate_bomb_is_limit_exceeded_and_leaves_no_child():
    started = time.monotonic()
    err = error_of(
        lambda: read_document_isolated(
            "pdf",
            make_flate_bomb_pdf(200 * 1024**2),
            ReaderLimits(timeout_s=5, max_memory_mb=512),
        )
    )
    assert err.code == "limit_exceeded"
    assert time.monotonic() - started < 8
    assert multiprocessing.active_children() == []
