"""Bộ đọc PDF: mỗi trang một đơn vị `p<n>`; không OCR."""

import io
import logging
import unicodedata

from pypdf import PasswordType, PdfReader
from pypdf.errors import (
    DependencyError,
    FileNotDecryptedError,
    LimitReachedError,
    PdfReadError,
)

from pipelines.readers.headings import NumberedHeadingDetector
from pipelines.readers.types import ReaderError, ReaderLimits, ReadResult, ReadWarning, Unit

# pypdf ghi cả byte đầu file vào log khi gặp file hỏng
logging.getLogger("pypdf").setLevel(logging.ERROR)


def _as_reader_error(err: Exception) -> ReaderError:
    if isinstance(err, ReaderError):
        return err
    if isinstance(err, MemoryError):  # RLIMIT_AS chạm trần bên trong pypdf
        return ReaderError("limit_exceeded", "memory")
    if isinstance(err, DependencyError | FileNotDecryptedError):
        return ReaderError("encrypted", type(err).__name__)
    if isinstance(err, LimitReachedError):  # pypdf tự chặn Flate bomb khi giải nén
        return ReaderError("limit_exceeded", "decompression")
    return ReaderError("parse_failed", type(err).__name__)


def _open(data: bytes) -> PdfReader:
    try:
        reader = PdfReader(io.BytesIO(data))
    except (NotImplementedError, PdfReadError) as err:
        # bộ xử lý bảo mật lạ hoặc từ điển /Encrypt hỏng: pypdf ném khi dựng PdfReader
        if b"/Encrypt" in data:
            raise ReaderError("encrypted", type(err).__name__) from err
        raise _as_reader_error(err) from err
    except Exception as err:
        raise _as_reader_error(err) from err
    if reader.is_encrypted:
        try:
            decrypted = reader.decrypt("") != PasswordType.NOT_DECRYPTED
        except MemoryError as err:
            raise _as_reader_error(err) from err
        except Exception as err:  # mọi lỗi giải mã, kể cả thuật toán lạ, là encrypted
            raise ReaderError("encrypted", type(err).__name__) from err
        if not decrypted:
            raise ReaderError("encrypted")
    return reader


def read_pdf(data: bytes, limits: ReaderLimits) -> ReadResult:
    reader = _open(data)
    try:
        page_count = len(reader.pages)
    except Exception as err:
        raise _as_reader_error(err) from err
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
        except NotImplementedError as err:
            if reader.is_encrypted:
                raise ReaderError("encrypted", type(err).__name__) from err
            raise _as_reader_error(err) from err
        except Exception as err:
            raise _as_reader_error(err) from err
        try:
            images += len(page.images)
        except MemoryError as err:
            raise _as_reader_error(err) from err
        except Exception:  # noqa: BLE001, S110  # ảnh hỏng chỉ làm mất số đếm, không hỏng tài liệu
            pass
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
