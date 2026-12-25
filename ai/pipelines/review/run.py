"""S5: một lời gọi LLM đọc bài nộp, chấm tiêu chí `review` và giải thích tiêu chí chưa đạt."""

import logging
import secrets
import time
from bisect import bisect_right
from collections.abc import Callable
from dataclasses import replace

from app.settings import Settings
from app.tracing import TraceHandle, Tracer
from pipelines.assessment.review_types import ReviewInput, ReviewOutcome
from pipelines.kb.tokens import estimate_tokens
from pipelines.llm.client import LlmClient
from pipelines.llm.types import (
    ChatMessage,
    DeadlineExceeded,
    GenerationOptions,
    LlmUnavailable,
    Prompt,
    StreamInterrupted,
)
from pipelines.review.code_view import NumberedCode, number_code
from pipelines.review.parse import ReviewParseError, parse_review_output
from pipelines.review.prompt import REVIEW_RETRY_VI, build_review_prompt
from pipelines.review.schemas import ReviewOutput
from pipelines.review.verify import verify_review

logger = logging.getLogger("ai.assessment")

# đọc trọn chưa tới phần này của bài thì không cho mức: giảng viên dễ duyệt mà không thấy lý do
_MIN_READ_RATIO = 0.5


class LlmReviewStep:
    """`clock` phải là đồng hồ của `llm`: `LlmClient` so `deadline` với đồng hồ của nó."""

    def __init__(
        self,
        llm: LlmClient,
        tracer: Tracer,
        settings: Settings,
        *,
        nonce_factory: Callable[[], str] = lambda: secrets.token_hex(8),
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._llm = llm
        self._tracer = tracer
        self._settings = settings
        self._nonce_factory = nonce_factory
        self._clock = clock

    async def review(self, inp: ReviewInput) -> ReviewOutcome:
        with self._tracer.task_trace(
            "assessment_review", inp.request_id, inp.student_ref
        ) as handle:
            code, prompt = self._fit_prompt(inp)
            if not code.valid_refs:
                # không dòng nào trích dẫn được thì mọi nhận xét đều sẽ bị loại
                logger.warning(
                    "assessment_review_no_code",
                    extra={"fields": {"limit": self._settings.review_max_prompt_tokens}},
                )
                # mọi dòng đã đưa vào mà vẫn không trích được (bị ẩn hết) thì không phải do thiếu chỗ
                cut = code.line_count < code.total_lines
                return ReviewOutcome(
                    status="skipped",
                    reason="no_room_for_code" if cut else None,
                    lines_sent=code.whole_lines,
                    lines_total=code.total_lines,
                )
            if code.truncated:
                logger.warning("assessment_review_code_cut", extra={"fields": _sizes(code)})
            try:
                output, model = await self._ask(prompt, handle)
            except (DeadlineExceeded, StreamInterrupted) as exc:
                raise LlmUnavailable(type(exc).__name__) from exc
            if output is None:
                return ReviewOutcome(
                    status="failed",
                    reason="invalid_output",
                    model=model,
                    trace_id=handle.trace_id,
                    lines_sent=code.whole_lines,
                    lines_total=code.total_lines,
                )
            verified = verify_review(
                output, inp, code, gray_min_lines=self._settings.gray_min_lines
            )
            handle.event(
                "review_verified",
                {
                    "dropped": verified.dropped,
                    "codeReplacements": verified.code_replacements,
                    "truncated": code.truncated,
                    **_sizes(code),
                },
            )
            items = verified.items
            if code.whole_lines < code.total_lines * _MIN_READ_RATIO:
                logger.warning("assessment_review_levels_withheld", extra={"fields": _sizes(code)})
                items = tuple(replace(item, level=None) for item in items)
            return ReviewOutcome(
                status="done",
                reason=None,
                items=items,
                suggestions=verified.suggestions,
                dropped_comments=verified.dropped,
                model=model,
                trace_id=handle.trace_id,
                lines_sent=code.whole_lines,
                lines_total=code.total_lines,
            )

    def _fit_prompt(self, inp: ReviewInput) -> tuple[NumberedCode, Prompt]:
        """Nhiều dòng code nhất mà cả prompt vẫn trong `review_max_prompt_tokens`."""
        nonce = self._nonce_factory()
        budget = self._settings.review_max_prompt_tokens

        def build(max_lines: int) -> tuple[NumberedCode, Prompt]:
            code = number_code(inp.files, inp.redacted_lines, max_lines=max_lines, nonce=nonce)
            return code, build_review_prompt(inp, code)

        def tokens(prompt: Prompt) -> int:
            text = prompt.system + "".join(message.content for message in prompt.messages)
            return estimate_tokens(text, self._settings.token_chars_per_token)

        code, prompt = build(self._settings.review_max_code_lines)
        if tokens(prompt) <= budget:
            return code, prompt
        fitting = bisect_right(
            range(1, code.line_count), budget, key=lambda lines: tokens(build(lines)[1])
        )
        return build(fitting)

    async def _ask(self, prompt: Prompt, handle: TraceHandle) -> tuple[ReviewOutput | None, str]:
        """Sai định dạng thì gọi lại một lần, chung hạn chót; vẫn sai thì `None`."""
        options = GenerationOptions(
            max_output_tokens=self._settings.review_max_output_tokens,
            temperature=self._settings.llm_temperature,
            thinking=self._settings.llm_thinking,  # type: ignore[arg-type]
        )
        deadline = self._clock() + self._settings.review_deadline_s
        text, usage = await self._llm.complete(prompt, options, deadline=deadline)
        handle.generation("review", usage.model, usage)
        try:
            return parse_review_output(text), usage.model
        except ReviewParseError:
            # nhà cung cấp có thể từ chối tin nhắn rỗng
            previous = (ChatMessage("assistant", text),) if text.strip() else ()
            retry = (*prompt.messages, *previous, ChatMessage("user", REVIEW_RETRY_VI))
        text, usage = await self._llm.complete(
            replace(prompt, messages=retry), options, deadline=deadline
        )
        handle.generation("review", usage.model, usage)
        try:
            return parse_review_output(text), usage.model
        except ReviewParseError:
            return None, usage.model


def _sizes(code: NumberedCode) -> dict[str, int]:
    return {"linesSent": code.whole_lines, "linesTotal": code.total_lines}
