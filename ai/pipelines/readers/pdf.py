"""Bộ đọc PDF: mỗi trang một đơn vị `p<n>`; không OCR."""

import contextlib
import io
import logging
import unicodedata

from pypdf import PasswordType, PdfReader
from pypdf.errors import DependencyError, FileNotDecryptedError

from pipelines.readers.headings import NumberedHeadingDetector
from pipelines.readers.types import ReaderError, ReaderLimits, ReadResult, ReadWarning, Unit

# pypdf ghi cả byte đầu file vào log khi gặp file hỏng
logging.getLogger("pypdf").setLevel(logging.ERROR)


def _open(data: bytes) -> PdfReader:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and reader.decrypt("") == PasswordType.NOT_DECRYPTED:
            raise ReaderError("encrypted")
        return reader
    except ReaderError:
        raise
    except (DependencyError, FileNotDecryptedError) as err:
        raise ReaderError("encrypted", type(err).__name__) from err
    except Exception as err:
        raise ReaderError("parse_failed", type(err).__name__) from err


def read_pdf(data: bytes, limits: ReaderLimits) -> ReadResult:
    reader = _open(data)
    try:
        page_count = len(reader.pages)
    except (DependencyError, FileNotDecryptedError) as err:
        raise ReaderError("encrypted", type(err).__name__) from err
    except Exception as err:
        raise ReaderError("parse_failed", type(err).__name__) from err
    if page_count == 0:
        raise ReaderError("empty_document")
    if page_count > limits.max_units:
        raise ReaderError("limit_exceeded", "max_units")

    detector = NumberedHeadingDetector()
    stack: list[str] = []
    units: list[Unit] = []
    empty_pages = 0
    images = 0
    total_chars = 0
    for number, page in enumerate(reader.pages, start=1):
        try:
            text = unicodedata.normalize("NFC", page.extract_text() or "")
        except (DependencyError, FileNotDecryptedError) as err:
            raise ReaderError("encrypted", type(err).__name__) from err
        except Exception as err:
            raise ReaderError("parse_failed", type(err).__name__) from err
        with contextlib.suppress(Exception):  # ảnh hỏng chỉ làm mất số đếm, không hỏng tài liệu
            images += len(page.images)
        total_chars += len(text)
        if total_chars > limits.max_chars:
            raise ReaderError("limit_exceeded", "max_chars")
        if not text.strip():
            empty_pages += 1
            continue

        lines = [line.rstrip() for line in text.split("\n")]
        first_heading_path: tuple[str, ...] = ()
        top_path: tuple[str, ...] | None = None
        seen_body_text = False
        for index, line in enumerate(lines):
            hit = detector.feed(line)
            if hit is None:
                if line.strip():
                    if top_path is None:
                        top_path = tuple(stack)
                    seen_body_text = True
                continue
            level, title = hit
            del stack[level - 1 :]
            stack.append(title)
            lines[index] = "#" * level + " " + title
            if not first_heading_path:
                first_heading_path = tuple(stack)
            if not seen_body_text:
                top_path = tuple(stack)
        section_path = top_path if top_path else first_heading_path
        units.append(
            Unit(ref=f"p{number}", page=number, section_path=section_path, text="\n".join(lines))
        )

    if not units:
        raise ReaderError("no_text_layer")
    warnings: list[ReadWarning] = []
    if empty_pages:
        warnings.append(ReadWarning("empty_pages", empty_pages))
    if images:
        warnings.append(ReadWarning("images_skipped", images))
    return ReadResult(units=tuple(units), warnings=tuple(warnings))
