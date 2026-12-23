"""Tự kiểm tra một bài nộp: S1 quy định, S2 biên dịch, S3 chạy test (spec mục 11.2).

Đồng bộ và không biết MongoDB: tiến độ báo qua `progress(stage)`, callback ném `LeaseLost` thì
dừng. Code của sinh viên chỉ chạy qua `Sandbox`.
"""

import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

from cpp.compile_command import CompileCommand, parse_compile_command
from runner.archive import GroupFiles
from runner.models import (
    AssessmentRequest,
    AssessmentResultView,
    BuildResult,
    BuildStatus,
    CheckEnvironment,
    CompileResult,
    GroupResult,
    GroupSkipReason,
    MemoryResult,
    ResultSummary,
    RulesResult,
    TestGroupSnapshot,
    TestsResult,
)
from runner.rules import blocks_build, check_rules
from runner.sandbox import Sandbox, SandboxLimits, SandboxResult, SandboxRun, Workspace

# https://github.com/google/sanitizers/wiki/AddressSanitizerLeakSanitizer
SANITIZER_ENV: Mapping[str, str] = {
    "ASAN_OPTIONS": "detect_leaks=1:abort_on_error=0:allocator_may_return_null=1",
    "LSAN_OPTIONS": "exitcode=23",
    "UBSAN_OPTIONS": "print_stacktrace=1:halt_on_error=0",
}

# 128 + SIGXFSZ: ghi file vượt `ulimit fsize`.
_EXIT_FILE_SIZE = 153


class LeaseLost(Exception):
    """Job đã bị `runner` khác nhận; dừng ngay, không ghi kết quả."""


@dataclass(frozen=True)
class GroupInput:
    snapshot: TestGroupSnapshot
    files: GroupFiles


@dataclass(frozen=True)
class CheckInput:
    request: AssessmentRequest
    submitted: Mapping[str, bytes]
    starter: Mapping[str, bytes]
    groups: Sequence[GroupInput]
    oversized: frozenset[str] = frozenset()


@dataclass(frozen=True)
class CheckConfig:
    compile_limits: SandboxLimits
    run_limits: SandboxLimits
    sanitizer_limits: SandboxLimits
    max_submit_file_bytes: int
    sanitizer_time_factor: int
    log_max_bytes: int = 8192
    job_timeout_s: float = 600.0


@dataclass(frozen=True)
class _BuildPlan:
    """Thư mục `b<k>/` và bản sanitizer `b<k>s/`; `sources` chồng lên file khung và file nộp."""

    directory: str
    command: CompileCommand
    sources: Mapping[str, bytes]

    @property
    def sanitizer_directory(self) -> str:
        return f"{self.directory}s"


@dataclass(frozen=True)
class _Build:
    plan: _BuildPlan
    # `None`: chưa dựng vì cả lượt hết giờ.
    result: BuildResult | None
    sanitizer: BuildResult


@dataclass(frozen=True)
class _Session:
    """Workspace đang mở cùng hạn của cả lượt."""

    workspace: Workspace
    cfg: CheckConfig
    progress: Callable[[str], None]
    clock: Callable[[], float]
    deadline: float

    def expired(self) -> bool:
        return self.clock() >= self.deadline

    def run(self, stage: str, run: SandboxRun) -> SandboxResult:
        result = self.workspace.run(run)
        self.progress(stage)
        return result


def run_self_check(
    inp: CheckInput,
    sandbox: Sandbox,
    cfg: CheckConfig,
    progress: Callable[[str], None],
    *,
    clock: Callable[[], float] = time.monotonic,
) -> AssessmentResultView:
    deadline = clock() + cfg.job_timeout_s
    progress("rules")
    rules = check_rules(
        inp.submitted,
        inp.request.submit_files,
        inp.request.rules,
        max_file_bytes=cfg.max_submit_file_bytes,
        oversized=inp.oversized,
    )
    if blocks_build(rules):
        compiled = CompileResult(**dict(_SKIPPED_BUILD), sanitizer=_SKIPPED_BUILD)
        groups = [_skipped_group(group, "rules_blocked") for group in inp.groups]
        memory = _memory_not_checked("rules_blocked")
        return _result(inp, sandbox, cfg, rules, compiled, groups, memory)

    plans, plan_of_group = _plan_builds(inp)
    with sandbox.workspace(_layout(inp, plans)) as workspace:
        session = _Session(workspace, cfg, progress, clock, deadline)
        progress("compile")
        builds = [_compile(session, plan, first=index == 0) for index, plan in enumerate(plans)]
        progress("tests")
        groups = [
            _run_group(group, builds[plan_index], uses_main_build=plan_index == 0)
            for group, plan_index in zip(inp.groups, plan_of_group, strict=True)
        ]
    main = builds[0]
    assert main.result is not None  # bản đầu tiên luôn được dựng
    compiled = CompileResult(**dict(main.result), sanitizer=main.sanitizer)
    memory = _memory_not_checked("run_incomplete" if main.result.ok else "compile_failed")
    return _result(inp, sandbox, cfg, rules, compiled, groups, memory)


def _plan_builds(inp: CheckInput) -> tuple[list[_BuildPlan], list[int]]:
    """Mỗi cặp (lệnh, file chồng thêm) dựng một lần; bản 0 là lệnh của bài tập lớn."""
    plans = [_BuildPlan("b0", parse_compile_command(inp.request.compile_command), {})]
    plan_of_group: list[int] = []
    for group in inp.groups:
        command = parse_compile_command(group.snapshot.compile_command)
        sources = group.files.sources
        index = next(
            (
                number
                for number, plan in enumerate(plans)
                if plan.command == command and plan.sources == sources
            ),
            len(plans),
        )
        if index == len(plans):
            plans.append(_BuildPlan(f"b{index}", command, sources))
        plan_of_group.append(index)
    return plans, plan_of_group


def _layout(inp: CheckInput, plans: Sequence[_BuildPlan]) -> dict[str, bytes]:
    submitted = {
        name: data for name, data in inp.submitted.items() if name in inp.request.submit_files
    }
    files: dict[str, bytes] = {}
    for plan in plans:
        tree = {**inp.starter, **submitted, **plan.sources}
        for directory in (plan.directory, plan.sanitizer_directory):
            files.update({f"{directory}/{path}": data for path, data in tree.items()})
    for index, group in enumerate(inp.groups):
        for case in group.files.cases:
            directory = _case_directory(index, case.name)
            files.update({f"{directory}/{path}": data for path, data in case.inputs.items()})
            if case.stdin is not None:
                files[f"{directory}/input"] = case.stdin
    return files


def _case_directory(group_index: int, case_name: str) -> str:
    return f"g{group_index}/{case_name}"


def _compile(session: _Session, plan: _BuildPlan, *, first: bool) -> _Build:
    if not first and session.expired():
        return _Build(plan, None, _SKIPPED_BUILD)
    result = _run_compiler(session, plan.command.argv, plan.directory)
    if not result.ok or session.expired():
        return _Build(plan, result, _SKIPPED_BUILD)
    sanitizer = _run_compiler(session, plan.command.sanitized(), plan.sanitizer_directory)
    return _Build(plan, result, sanitizer)


def _run_compiler(session: _Session, argv: tuple[str, ...], directory: str) -> BuildResult:
    run = SandboxRun(argv=argv, cwd=directory, limits=session.cfg.compile_limits, writable=True)
    result = session.run("compile", run)
    log, cut = _clip(result.stdout + result.stderr, session.cfg.log_max_bytes)
    status = _build_status(result)
    return BuildResult(
        ok=status == "ok",
        status=status,
        exit_code=result.exit_code,
        log=log,
        log_truncated=cut or result.output_truncated,
    )


def _build_status(result: SandboxResult) -> BuildStatus:
    if result.timed_out:
        return "time_limit"
    if result.oom_killed:
        return "memory_limit"
    if result.exit_code == _EXIT_FILE_SIZE:
        return "output_limit"
    return "ok" if result.exit_code == 0 else "failed"


def _run_group(group: GroupInput, build: _Build, *, uses_main_build: bool) -> GroupResult:
    if build.result is None:
        return _skipped_group(group, "job_time_limit")
    shown_build = None if uses_main_build else build.result
    if not build.result.ok:
        reason: GroupSkipReason = "compile_failed" if uses_main_build else "build_failed"
        return _skipped_group(group, reason, build=shown_build)
    return GroupResult(
        **_group_identity(group),
        status="ran",
        skipped_reason=None,
        build=shown_build,
        passed=0,
        cases=[],
    )


def _skipped_group(
    group: GroupInput, reason: GroupSkipReason, *, build: BuildResult | None = None
) -> GroupResult:
    return GroupResult(
        **_group_identity(group),
        status="skipped",
        skipped_reason=reason,
        build=build,
        passed=0,
        cases=[],
    )


def _group_identity(group: GroupInput) -> dict[str, object]:
    return {
        **group.snapshot.model_dump(include={"group_id", "name", "kind", "visibility"}),
        "total": len(group.files.cases),
    }


def _memory_not_checked(reason: str) -> MemoryResult:
    return MemoryResult(checked=False, detected=False, skipped_reason=reason, findings=[])


def _result(
    inp: CheckInput,
    sandbox: Sandbox,
    cfg: CheckConfig,
    rules: RulesResult,
    compiled: CompileResult,
    groups: list[GroupResult],
    memory: MemoryResult,
) -> AssessmentResultView:
    return AssessmentResultView(
        mode=inp.request.mode,
        summary=ResultSummary(
            rules_ok=rules.ok,
            compile_ok=compiled.ok,
            tests_passed=sum(group.passed for group in groups),
            tests_total=sum(group.total for group in groups),
            memory_clean=None,
        ),
        rules=rules,
        compile=compiled,
        tests=TestsResult(groups=groups, memory=memory),
        environment=CheckEnvironment(
            image=sandbox.image,
            run_time_limit_ms=round(cfg.run_limits.wall_s * 1000),
            run_memory_mb=cfg.run_limits.memory_mb,
            output_limit_bytes=cfg.run_limits.output_bytes,
            sanitizer_time_factor=cfg.sanitizer_time_factor,
        ),
    )


def _clip(data: bytes, limit: int) -> tuple[str, bool]:
    """Giữ phần đầu, tối đa `limit` byte UTF-8 sau khi thay byte hỏng."""
    encoded = data.decode("utf-8", errors="replace").encode("utf-8")
    return encoded[:limit].decode("utf-8", errors="ignore"), len(encoded) > limit


_SKIPPED_BUILD = BuildResult(
    ok=False, status="skipped", exit_code=None, log="", log_truncated=False
)
