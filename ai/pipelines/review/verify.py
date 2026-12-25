"""Kiểm kết quả của model trước khi lưu: mã tiêu chí, mức, trích dẫn, danh tính và code lời giải."""

import re
from dataclasses import dataclass, replace

from pipelines.answer.code_guard import guard_texts
from pipelines.answer.schemas import AnswerPolicy
from pipelines.answer.scrub import scrub_pii
from pipelines.assessment.review_types import ReviewedItem, ReviewInput
from pipelines.review.code_view import NumberedCode
from pipelines.review.schemas import CodeCitationOut, ReviewOutput

_LINE_PREFIX = re.compile(r"^\s*\d+\|")
_SPACES = re.compile(r"\s+")
# ngắn hơn thì phải là trọn dòng: `int` hay `}` có ở quá nhiều dòng
_MIN_PARTIAL_QUOTE_CHARS = 8


@dataclass(frozen=True)
class VerifiedReview:
    items: tuple[ReviewedItem, ...]
    suggestions: tuple[str, ...]
    dropped: int
    code_replacements: int


def verify_review(
    output: ReviewOutput, inp: ReviewInput, code: NumberedCode, *, gray_min_lines: int
) -> VerifiedReview:
    evidence = {target.code: target.evidence for target in inp.targets}
    items: list[ReviewedItem] = []
    seen: set[str] = set()
    for item in output.items:
        if item.code not in evidence or item.code in seen:
            continue
        seen.add(item.code)
        graded = evidence[item.code] == "review"
        if graded and item.level not in range(4):
            continue
        cited = dict.fromkeys(
            (ref.file, ref.line) for ref in item.citations if _quote_matches(ref, code)
        )
        citations = tuple(cited)
        if not citations:
            continue
        items.append(
            ReviewedItem(
                code=item.code,
                level=item.level if graded else None,
                comment=item.comment,
                citations=citations,
            )
        )
    texts = [scrub_pii(text) for text in (*(i.comment for i in items), *output.suggestions)]
    guarded, replacements = guard_texts(
        texts,
        AnswerPolicy(**inp.policy.model_dump()),
        gray_min_lines=gray_min_lines,
        # nhắc lại đúng code của sinh viên thì không lộ gì
        is_known=lambda span: any(_quotes(span, line) for line in code.citable.values()),
    )
    cleaned = [text.strip() for text in guarded]
    return VerifiedReview(
        items=tuple(
            replace(item, comment=comment) for item, comment in zip(items, cleaned, strict=False)
        ),
        suggestions=tuple(filter(None, cleaned[len(items) :])),
        dropped=len(output.items) - len(items),
        code_replacements=len(replacements),
    )


def _quote_matches(ref: CodeCitationOut, code: NumberedCode) -> bool:
    """Câu trích phải nằm trên đúng dòng model ghi."""
    return _quotes(_LINE_PREFIX.sub("", ref.quote), code.citable.get((ref.file, ref.line), ""))


def _quotes(quote: str, line: str) -> bool:
    """Chỉ bỏ qua khác biệt về khoảng trắng."""
    quote, line = _SPACES.sub("", quote), _SPACES.sub("", line)
    if not line or not quote:
        return False
    return quote == line or (len(quote) >= _MIN_PARTIAL_QUOTE_CHARS and quote in line)
