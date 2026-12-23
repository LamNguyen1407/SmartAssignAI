"""S4 của chế độ đánh giá, và chuỗi S1–S4 của một bài (spec mục 11.2)."""

import asyncio
import logging
from collections.abc import Awaitable, Callable

from pipelines.isolation import ChildFailed
from runner.docker_sandbox import SandboxImageMissing
from runner.hidden import public_only, redact_hidden
from runner.metrics import measure_functions_isolated
from runner.models import (
    AssessmentResultView,
    CppcheckResult,
    FunctionMetric,
    OutcomeResultView,
    StaticResult,
)
from runner.pipeline import CheckInput, run_self_check
from runner.sandbox import Sandbox
from runner.settings import RunnerSettings, check_config
from runner.static_analysis import run_cppcheck

logger = logging.getLogger("ai.runner.static")


async def run_assessment_checks(
    inp: CheckInput,
    sandbox: Sandbox,
    static_sandbox: Sandbox,
    settings: RunnerSettings,
    progress: Callable[[str], None],
    beat: Callable[[], Awaitable[None]],
) -> AssessmentResultView:
    """`progress` được gọi từ luồng khác; cả nó và `beat` ném `LeaseLost` khi mất lease."""
    assessing = inp.request.mode == "assessment"
    checked = await asyncio.to_thread(
        run_self_check,
        inp if assessing else public_only(inp),
        sandbox,
        check_config(settings.sandbox),
        progress,
    )
    if not assessing:
        return redact_hidden(checked)
    # Bài không biên dịch được vẫn có S4: phát hiện tĩnh vẫn là bằng chứng (D6).
    await asyncio.to_thread(progress, "static")
    static = await run_static_stage(inp, static_sandbox, settings, beat)
    return redact_hidden(OutcomeResultView(**dict(checked), static=static))


async def run_static_stage(
    inp: CheckInput,
    static_sandbox: Sandbox,
    settings: RunnerSettings,
    beat: Callable[[], Awaitable[None]],
) -> StaticResult:
    await beat()
    cppcheck = await _cppcheck(inp, static_sandbox, settings)
    await beat()
    functions = await _measure(inp, settings)
    return StaticResult(
        image=static_sandbox.image,
        cppcheck=cppcheck,
        lizard_status="tool_error" if functions is None else "ok",
        functions=functions or [],
    )


async def _cppcheck(
    inp: CheckInput, static_sandbox: Sandbox, settings: RunnerSettings
) -> CppcheckResult:
    try:
        await asyncio.to_thread(static_sandbox.ping)
    except SandboxImageMissing:
        logger.warning(
            "static_image_missing",
            extra={
                "fields": {
                    "submissionId": inp.request.submission_id,
                    "image": static_sandbox.image,
                }
            },
        )
        return CppcheckResult(
            status="tool_error",
            reason="image_missing",
            error_count=0,
            warning_count=0,
            findings=[],
        )
    return await asyncio.to_thread(
        run_cppcheck, static_sandbox, inp, settings.static, settings.sandbox
    )


async def _measure(inp: CheckInput, settings: RunnerSettings) -> list[FunctionMetric] | None:
    sources = {
        name: inp.submitted[name].decode("utf-8", "replace")
        for name in inp.request.submit_files
        if name in inp.submitted
    }
    try:
        return await asyncio.to_thread(
            measure_functions_isolated,
            sources,
            max_functions=settings.static.max_functions,
            timeout_s=settings.static.lizard_timeout_s,
        )
    except ChildFailed as exc:
        fields = {
            "submissionId": inp.request.submission_id,
            "code": type(exc).__name__,
            "reason": str(exc),  # rỗng, hoặc tên lớp lỗi
        }
        logger.warning("lizard_failed", extra={"fields": fields})
        return None
