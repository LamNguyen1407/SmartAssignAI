"""Đọc JSON từ câu trả lời của model."""

import re
from collections.abc import Iterator

from pydantic import ValidationError

from pipelines.review.schemas import ReviewOutput

_JSON_FENCE = re.compile(r"```json\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)


class ReviewParseError(ValueError):
    """Không đọc được kết quả; message không chứa chữ của model."""


def parse_review_output(text: str) -> ReviewOutput:
    for candidate in _candidates(text):
        try:
            return ReviewOutput.model_validate_json(candidate)
        except ValidationError:
            continue
    raise ReviewParseError("câu trả lời không có object JSON đúng mẫu")


def _candidates(text: str) -> Iterator[str]:
    yield text
    fence = _JSON_FENCE.search(text)
    if fence is not None:
        yield fence[1]
    yield text[text.find("{") : text.rfind("}") + 1]
