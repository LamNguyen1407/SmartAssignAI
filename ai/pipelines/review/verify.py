"""Kiểm kết quả của model trước khi lưu: mã tiêu chí, mức, trích dẫn, danh tính và code lời giải."""

from dataclasses import dataclass

from pipelines.answer.code_guard import guard_text
from pipelines.answer.schemas import AnswerPolicy
from pipelines.answer.scrub import scrub_pii
from pipelines.assessment.review_types import ReviewedItem, ReviewInput
from pipelines.review.code_view import NumberedCode
from pipelines.review.schemas import ReviewOutput


@dataclass(frozen=True)
class VerifiedReview:
    items: tuple[ReviewedItem, ...]
    suggestions: tuple[str, ...]
    dropped: int
    code_replacements: int


def verify_review(output: ReviewOutput, inp: ReviewInput, code: NumberedCode) -> VerifiedReview:
    evidence = {target.code: target.evidence for target in inp.targets}
    policy = AnswerPolicy(**inp.policy.model_dump())
    replaced = 0

    def clean(text: str) -> str:
        nonlocal replaced
        guarded, replacements = guard_text(scrub_pii(text), policy)
        replaced += len(replacements)
        return guarded.strip()

    items: list[ReviewedItem] = []
    seen: set[str] = set()
    for item in output.items:
        if item.code not in evidence or item.code in seen:
            continue
        seen.add(item.code)
        graded = evidence[item.code] == "review"
        if graded and item.level not in range(4):
            continue
        cited = dict.fromkeys((ref.file, ref.line) for ref in item.citations)
        citations = tuple(ref for ref in cited if ref in code.valid_refs)
        if not citations:
            continue
        items.append(
            ReviewedItem(
                code=item.code,
                level=item.level if graded else None,
                comment=clean(item.comment),
                citations=citations,
            )
        )
    suggestions = tuple(filter(None, map(clean, output.suggestions)))
    return VerifiedReview(
        items=tuple(items),
        suggestions=suggestions,
        dropped=len(output.items) - len(items),
        code_replacements=replaced,
    )
