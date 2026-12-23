"""Hai phiên bản của đề mẫu: bản 1.0 dựng lại từ bản 1.1 trong repo, không chép thêm một đề."""

import re

from answer_fixtures import SAMPLE_SPEC

from pipelines.kb.store import KbPage
from pipelines.readers import read_document
from pipelines.readers.headings import section_no

_REPLACED = (
    ("(phiên bản 1.1)", "(phiên bản 1.0)"),
    (
        "Phiên bản 1.1, phát hành ngày 21/09/2026",
        "Phiên bản 1.0, phát hành ngày 07/09/2026",
    ),
    ("**91.000**", "**90.000**"),
)
_ADDED_LINES = ("- Dòng trống (sau khi bỏ", "| 1.1 | 21/09/2026 |")


def sample_v11() -> str:
    return SAMPLE_SPEC.read_text("utf-8")


def replace_once(text: str, old: str, new: str) -> str:
    assert text.count(old) == 1, old
    return text.replace(old, new)


def sample_v10() -> str:
    text = sample_v11()
    for old, new in _REPLACED:
        text = replace_once(text, old, new)
    for start in _ADDED_LINES:
        text, removed = re.subn(rf"^{re.escape(start)}.*\n", "", text, flags=re.MULTILINE)
        assert removed == 1, start
    return text


def pages_of(fmt: str, data: bytes, document_id: str) -> list[KbPage]:
    return [
        KbPage(
            document_id=document_id,
            run_id=f"run-{document_id}",
            order=i,
            ref=u.ref,
            page=u.page,
            section_path=u.section_path,
            section_no=section_no(u.section_path),
            text=u.text,
        )
        for i, u in enumerate(read_document(fmt, data).units)
    ]
