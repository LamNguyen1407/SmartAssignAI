"""Giao diện giữa `ai-worker` và bước LLM đọc code (S5)."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

from runner.models import EvidenceType, ReviewPolicy


@dataclass(frozen=True)
class ReviewTarget:
    code: str
    title: str
    description: str
    evidence: EvidenceType
    levels: tuple[str, ...]
    score: float | None


@dataclass(frozen=True)
class ReviewInput:
    request_id: str
    student_ref: str
    files: Mapping[str, str]
    redacted_lines: Mapping[str, Sequence[int]]
    policy: ReviewPolicy
    targets: tuple[ReviewTarget, ...]
    evidence_lines: tuple[str, ...]


@dataclass(frozen=True)
class ReviewedItem:
    code: str
    level: int | None
    comment: str
    citations: tuple[tuple[str, int], ...]


@dataclass(frozen=True)
class ReviewOutcome:
    status: Literal["done", "skipped", "failed"]
    reason: str | None
    items: tuple[ReviewedItem, ...] = ()
    suggestions: tuple[str, ...] = ()
    dropped_comments: int = 0
    model: str | None = None
    trace_id: str | None = None
    lines_sent: int | None = None
    lines_total: int | None = None


class ReviewStep(Protocol):
    async def review(self, inp: ReviewInput) -> ReviewOutcome:
        """Mọi lỗi nhà cung cấp ném `LlmUnavailable`; sai định dạng thì trả `status="failed"`."""
        ...


def skipped_review(reason: str | None) -> ReviewOutcome:
    return ReviewOutcome(status="skipped", reason=reason)
