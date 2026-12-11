"""Ẩn danh văn bản trước khi vào prompt hoặc trace (C12). Không đoán tên người."""

import re

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_STUDENT_ID = re.compile(
    r"\b(mssv|msv|mã số sinh viên|mã sinh viên|student id)(\s*[:=]?\s*)\d{5,10}\b",
    re.IGNORECASE,
)
_PHONE = re.compile(r"\b0[35789]\d{8}\b")


def scrub_pii(text: str) -> str:
    text = _EMAIL.sub("[email]", text)
    text = _STUDENT_ID.sub(lambda m: f"{m.group(1)}{m.group(2)}[mã số]", text)
    return _PHONE.sub("[số điện thoại]", text)
