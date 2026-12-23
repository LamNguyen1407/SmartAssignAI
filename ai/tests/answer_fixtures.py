"""Dữ liệu dựng chung cho test của pipeline trả lời (đề mẫu tự viết, không có dữ liệu thật)."""

from pathlib import Path

from pipelines.answer.schemas import AnswerPolicy, AnswerRequest
from pipelines.kb.store import KbDocument, KbPage
from pipelines.readers import ReaderLimits, ReadResult
from pipelines.readers.docx import read_docx
from pipelines.readers.headings import section_no
from pipelines.readers.markdown import split_markdown
from pipelines.readers.pdf import read_pdf

SAMPLE_SPEC = Path(__file__).parents[1] / "evaluation" / "fixtures" / "sample-spec" / "spec.md"
SAMPLE_SPEC_PDF = SAMPLE_SPEC.with_name("spec.pdf")
DOCUMENT_ID = "665f00000000000000000101"
ASSIGNMENT_ID = "665f00000000000000000201"
USER_REF = "3f9a1c0e5b7d2468ace013579bdf2468"
POLICY = AnswerPolicy(
    protected_identifiers=["normalizePlate", "calculateFee", "totalFeeByPlate"], max_code_lines=10
)


def sample_pages(document_id: str = DOCUMENT_ID, run_id: str = "run-1") -> list[KbPage]:
    return _pages(split_markdown(SAMPLE_SPEC.read_text("utf-8")), document_id, run_id)


def sample_pdf_pages() -> list[KbPage]:
    """Cùng đề ở bản PDF: mỗi trang một đơn vị, mục có thể bắt đầu giữa trang."""
    return _pages(read_pdf(SAMPLE_SPEC_PDF.read_bytes(), ReaderLimits()), DOCUMENT_ID, "run-1")


def sample_docx_pages() -> list[KbPage]:
    data = SAMPLE_SPEC.with_name("spec.docx").read_bytes()
    return _pages(read_docx(data, ReaderLimits()), DOCUMENT_ID, "run-1")


def sample_txt_pages() -> list[KbPage]:
    text = SAMPLE_SPEC.with_name("spec.txt").read_text("utf-8")
    return _pages(split_markdown(text), DOCUMENT_ID, "run-1")


def _pages(result: ReadResult, document_id: str, run_id: str) -> list[KbPage]:
    return [
        KbPage(
            document_id=document_id,
            run_id=run_id,
            order=i,
            ref=u.ref,
            page=u.page,
            section_path=u.section_path,
            section_no=section_no(u.section_path),
            text=u.text,
        )
        for i, u in enumerate(result.units)
    ]


def sample_doc(pages: list[KbPage] | None = None, **overrides: object) -> KbDocument:
    fields: dict[str, object] = {
        "document_id": DOCUMENT_ID,
        "assignment_id": ASSIGNMENT_ID,
        "course_id": "665f00000000000000000001",
        "version": 1,
        "format": "md",
        "active_run_id": "run-1",
        "spec_tokens": 6000,
        "unit_count": len(pages or sample_pages()),
    }
    fields.update(overrides)
    return KbDocument(**fields)  # type: ignore[arg-type]


def make_request(**overrides: object) -> AnswerRequest:
    fields: dict[str, object] = {
        "request_id": "req-0001-sample",
        "assignment_id": ASSIGNMENT_ID,
        "spec_document_id": DOCUMENT_ID,
        "question": "Hàm normalizePlate trả về gì khi chuỗi rỗng?",
        "history": [],
        "history_summary": "",
        "user_ref": USER_REF,
        "policy": POLICY,
        "mode_override": None,
    }
    fields.update(overrides)
    return AnswerRequest(**fields)  # type: ignore[arg-type]
