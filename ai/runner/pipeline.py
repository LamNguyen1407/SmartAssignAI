"""Tự kiểm tra một bài nộp: S1 quy định, S2 biên dịch, S3 chạy test (spec mục 11.2).

Đồng bộ và không biết MongoDB: tiến độ báo qua `progress(stage)`, callback ném `LeaseLost` thì
dừng. Code của sinh viên chỉ chạy qua `Sandbox`.
"""

import time
from collections.abc import Callable, Mapping, Sequence
from contextlib import ExitStack
from dataclasses import dataclass, field, replace

from cpp.compile_command import CompileCommand, parse_compile_command
from runner.archive import GroupFiles, TestCaseSpec
from runner.compare import first_difference, outputs_match
from runner.models import (
    AssessmentRequest,
    AssessmentResultView,
    BuildResult,
    BuildStatus,
    CaseResult,
    CheckEnvironment,
    CompareMode,
    CompileResult,
    GroupResult,
    GroupSkipReason,
    MemoryFinding,
    MemoryResult,
    MemorySkipReason,
    ResultSummary,
    RulesResult,
    TestGroupSnapshot,
    TestsResult,
    Verdict,
)
from runner.rules import blocks_build, check_rules
from runner.sandbox import (
    REPORT_PATH,
    WORK_ROOT,
    Sandbox,
    SandboxLimits,
    SandboxResult,
    SandboxRun,
    Workspace,
)
from runner.sanitizer import (
    finished_normally,
    leak_check_failed,
    parse_report_findings,
    parse_sanitizer_findings,
    sanitizer_interference,
)

# `exitcode` trong LSAN_OPTIONS: có rò rỉ.
_EXIT_LEAK = 23
# https://github.com/google/sanitizers/wiki/AddressSanitizerLeakSanitizer
SANITIZER_ENV: Mapping[str, str] = {
    "ASAN_OPTIONS": "detect_leaks=1:abort_on_error=0:allocator_may_return_null=1",
    "LSAN_OPTIONS": f"exitcode={_EXIT_LEAK}",
    "UBSAN_OPTIONS": "print_stacktrace=1:halt_on_error=0",
}
# Lượt sanitizer của chế độ đánh giá: báo cáo vào file, lỗi UB (bản dựng `trap`) thành báo cáo của
# ASan, và `atexit` ghi thống kê khi tiến trình kết thúc bình thường. Giá trị 2: chương trình không
# thay được handler của ASan, nên không giấu được lỗi bằng một handler gọi `exit(0)`.
REPORT_ENV: Mapping[str, str] = {
    "ASAN_OPTIONS": (
        f"{SANITIZER_ENV['ASAN_OPTIONS']}:handle_sigill=2:handle_sigtrap=2:handle_segv=2"
        f":handle_sigbus=2:handle_sigfpe=2:atexit=1:log_path={REPORT_PATH}"
    ),
    "LSAN_OPTIONS": f"{SANITIZER_ENV['LSAN_OPTIONS']}:log_path={REPORT_PATH}",
}

# 128 + SIGXFSZ: ghi file vượt `ulimit fsize`.
_EXIT_FILE_SIZE = 153
# 128 + số signal (1–64): chương trình chết vì signal.
_SIGNAL_EXITS = range(129, 193)
_LIMIT_VERDICTS = ("time_limit", "memory_limit", "output_limit")

_MAIN_BUILD = "b0"
_MAX_DETAILED_FAILURES = 20
_MAX_STDERR_BYTES = 1024
_MAX_FINDINGS = 50
_MIB = 1_048_576


class LeaseLost(Exception):
    """Job đã bị `runner` khác nhận; dừng ngay, không ghi kết quả."""


class StagedFilesTooLarge(Exception):
    """File dàn cho mọi bản dựng của một lượt vượt trần; thử lại cũng vô ích."""

    def __init__(self, total_bytes: int, builds: int, max_bytes: int) -> None:
        self.fields = {"stagedBytes": total_bytes, "maxBytes": max_bytes, "builds": builds}
        super().__init__(
            f"cần dàn {total_bytes / _MIB:.1f} MiB cho {builds} bản dựng, quá trần "
            f"{max_bytes / _MIB:.1f} MiB; giảm file khung hoặc bớt số nhóm test cần bản dựng riêng"
        )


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
    staged_max_bytes: int = 67_108_864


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
    workspace: Workspace | None = None


@dataclass(frozen=True)
class _Session:
    """Sandbox cùng hạn của cả lượt; `open_builds` giữ workspace của các bản dựng tới khi xong."""

    sandbox: Sandbox
    open_builds: ExitStack
    cfg: CheckConfig
    progress: Callable[[str], None]
    clock: Callable[[], float]
    deadline: float

    def expired(self) -> bool:
        return self.clock() >= self.deadline

    def run(self, stage: str, workspace: Workspace, run: SandboxRun) -> SandboxResult:
        result = workspace.run(run)
        self.progress(stage)
        return result


@dataclass
class _MemoryEvidence:
    """Gom các lượt sanitizer; chỉ là bằng chứng, không quyết định `verdict` (D8).

    `graded`: chế độ đánh giá, `result.stderr` là file báo cáo và lượt không có finding chỉ được
    tính là sạch khi báo cáo cho thấy tiến trình đã kết thúc bình thường.
    """

    graded: bool = False
    untrusted: bool = False
    findings: list[MemoryFinding] = field(default_factory=list)
    finished_runs: int = 0
    leak_check_unavailable: bool = False

    def add(
        self, group_id: str, case_name: str, result: SandboxResult, *, normal_exit: int | None
    ) -> None:
        parse = parse_report_findings if self.graded else parse_sanitizer_findings
        findings = [
            MemoryFinding(code=code, group_id=group_id, case=case_name, summary=summary)
            for code, summary in parse(result.stderr)
        ]
        self.findings += findings
        if _limit_verdict(result) is not None or _died_by_signal(result):
            return
        check_failed = leak_check_failed(result.stderr)
        if not findings and not check_failed:
            # Mã thoát báo rò rỉ mà mất báo cáo (chương trình đã đóng stderr): chưa kiểm xong.
            report_lost = result.exit_code == _EXIT_LEAK != normal_exit
            if self.graded and not report_lost and not finished_normally(result.stderr):
                self.untrusted = True
                return
            # Mã thoát khác lượt thường: ASan không khởi động được, chương trình không chạy được,
            # hoặc báo cáo đã mất. Chưa kiểm xong.
            if result.exit_code != normal_exit:
                return
        self.finished_runs += 1
        self.leak_check_unavailable |= check_failed

    def result(self, builds: Sequence[_Build], total_cases: int) -> MemoryResult:
        return MemoryResult(
            checked=self.finished_runs > 0,
            detected=bool(self.findings),
            skipped_reason=self._skipped_reason(builds, total_cases),
            findings=self.findings[:_MAX_FINDINGS],
        )

    def _skipped_reason(
        self, builds: Sequence[_Build], total_cases: int
    ) -> MemorySkipReason | None:
        main = builds[0].result
        if main is None or not main.ok:
            return "compile_failed"
        if any(not build.sanitizer.ok and build.sanitizer.status != "skipped" for build in builds):
            return "sanitizer_build_failed"
        if self.untrusted:
            return "evidence_untrusted"
        if self.finished_runs == 0 or self.finished_runs < total_cases:
            return "run_incomplete"
        return "leak_check_unavailable" if self.leak_check_unavailable else None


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
        deadline=deadline,
        clock=clock,
    )
    if blocks_build(rules):
        compiled = CompileResult(**dict(_SKIPPED_BUILD), sanitizer=_SKIPPED_BUILD)
        groups = [_skipped_group(group, "rules_blocked") for group in inp.groups]
        memory = MemoryResult(
            checked=False, detected=False, skipped_reason="rules_blocked", findings=[]
        )
        return _result(inp, sandbox, cfg, rules, compiled, groups, memory)

    plans, plan_of_group = _plan_builds(inp)
    _check_staged_size(inp, plans, cfg.staged_max_bytes)
    with ExitStack() as open_builds:
        session = _Session(sandbox, open_builds, cfg, progress, clock, deadline)
        progress("compile")
        builds = [
            _compile(session, inp, plan, first=index == 0) for index, plan in enumerate(plans)
        ]
        progress("tests")
        graded = inp.request.mode == "assessment"
        evidence = _MemoryEvidence(
            graded=graded, untrusted=graded and sanitizer_interference(_submit_files(inp))
        )
        groups = [
            _run_group(session, group, builds[number], evidence)
            for group, number in zip(inp.groups, plan_of_group, strict=True)
        ]
    main = builds[0]
    assert main.result is not None  # bản đầu tiên luôn được dựng
    compiled = CompileResult(**dict(main.result), sanitizer=main.sanitizer)
    memory = evidence.result(builds, sum(group.total for group in groups))
    return _result(inp, sandbox, cfg, rules, compiled, groups, memory)


def _plan_builds(inp: CheckInput) -> tuple[list[_BuildPlan], list[int]]:
    """Mỗi cặp (lệnh, file chồng thêm) dựng một lần; bản 0 là lệnh của bài tập lớn."""
    plans = [_BuildPlan(_MAIN_BUILD, parse_compile_command(inp.request.compile_command), {})]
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


def _submit_files(inp: CheckInput) -> dict[str, bytes]:
    return {name: data for name, data in inp.submitted.items() if name in inp.request.submit_files}


def _build_files(inp: CheckInput, plan: _BuildPlan) -> dict[str, bytes]:
    """Chỉ có file của chính bản dựng: bản công khai không bao giờ thấy driver của nhóm ẩn."""
    overlay = {**_submit_files(inp), **plan.sources}
    folders = tuple(f"{name}/" for name in overlay)
    # File chồng lên thắng cả thư mục cùng tên trong file khung.
    starter = {path: data for path, data in inp.starter.items() if not path.startswith(folders)}
    tree = {**starter, **overlay}
    return {
        f"{directory}/{path}": data
        for directory in (plan.directory, plan.sanitizer_directory)
        for path, data in tree.items()
    }


def _check_staged_size(inp: CheckInput, plans: Sequence[_BuildPlan], max_bytes: int) -> None:
    """Workspace của mọi bản dựng mở tới hết lượt, nên trần tính trên tổng của chúng."""
    total = sum(len(data) for plan in plans for data in _build_files(inp, plan).values())
    if total > max_bytes:
        raise StagedFilesTooLarge(total, len(plans), max_bytes)


def _case_files(case: TestCaseSpec) -> dict[str, bytes]:
    """Chỉ input của case; `expected`, mã thoát và tên case không vào workspace nào."""
    files = dict(case.inputs)
    if case.stdin is not None:
        files["input"] = case.stdin
    return files or {".keep": b""}


def _compile(session: _Session, inp: CheckInput, plan: _BuildPlan, *, first: bool) -> _Build:
    if not first and session.expired():
        return _Build(plan, None, _SKIPPED_BUILD)
    workspace = session.open_builds.enter_context(
        session.sandbox.workspace(_build_files(inp, plan))
    )
    result = _run_compiler(session, workspace, plan.command.argv, plan.directory)
    if not result.ok or session.expired():
        return _Build(plan, result, _SKIPPED_BUILD, workspace)
    sanitizer = _run_compiler(
        session,
        workspace,
        plan.command.sanitized(trap=inp.request.mode == "assessment"),
        plan.sanitizer_directory,
    )
    return _Build(plan, result, sanitizer, workspace)


def _run_compiler(
    session: _Session, workspace: Workspace, argv: tuple[str, ...], directory: str
) -> BuildResult:
    run = SandboxRun(argv=argv, cwd=directory, limits=session.cfg.compile_limits, writable=True)
    result = session.run("compile", workspace, run)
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


def _run_group(
    session: _Session, group: GroupInput, build: _Build, evidence: _MemoryEvidence
) -> GroupResult:
    if build.result is None:
        return _skipped_group(group, "job_time_limit")
    # Bản dựng chung của bài đã nằm ở `compile`, không lặp lại trong nhóm.
    is_main = build.plan.directory == _MAIN_BUILD
    shown_build = None if is_main else build.result
    if not build.result.ok:
        return _skipped_group(
            group, "compile_failed" if is_main else "build_failed", build=shown_build
        )
    cases: list[CaseResult] = []
    detailed = 0
    for case in group.files.cases:
        if session.expired():
            cases.append(_not_run(case))
            continue
        item = _run_case(
            session,
            group.snapshot,
            case,
            build,
            evidence,
            with_details=detailed < _MAX_DETAILED_FAILURES,
        )
        detailed += item.verdict != "passed"
        cases.append(item)
    return GroupResult(
        **_group_identity(group),
        status="ran",
        skipped_reason=None,
        build=shown_build,
        passed=sum(item.verdict == "passed" for item in cases),
        cases=cases,
    )


def _run_case(
    session: _Session,
    snapshot: TestGroupSnapshot,
    case: TestCaseSpec,
    build: _Build,
    evidence: _MemoryEvidence,
    *,
    with_details: bool,
) -> CaseResult:
    assert build.workspace is not None  # nhóm chỉ chạy khi bản dựng của nó đạt
    args = (case.name,) if snapshot.kind == "driver" else case.args
    executable = build.plan.command.output
    with session.sandbox.workspace(_case_files(case)) as inputs:
        run = SandboxRun(
            argv=(f"{WORK_ROOT}/{build.plan.directory}/{executable}", *args),
            cwd="",
            limits=session.cfg.run_limits,
            stdin=None if case.stdin is None else "input",
            inputs=inputs,
        )
        result = session.run("tests", build.workspace, run)
        verdict = _verdict(result, case, snapshot.compare)

        if build.sanitizer.ok and verdict not in _LIMIT_VERDICTS and not session.expired():
            sanitizer_run = replace(
                run,
                argv=(f"{WORK_ROOT}/{build.plan.sanitizer_directory}/{executable}", *args),
                limits=session.cfg.sanitizer_limits,
                env=REPORT_ENV if evidence.graded else SANITIZER_ENV,
                report_only=evidence.graded,
            )
            evidence.add(
                snapshot.group_id,
                case.name,
                session.run("tests", build.workspace, sanitizer_run),
                normal_exit=result.exit_code,
            )

    show = with_details and verdict != "passed"
    return CaseResult(
        name=case.name,
        verdict=verdict,
        exit_code=result.exit_code,
        expected_exit_code=case.exit_code,
        duration_ms=result.duration_ms,
        diff=first_difference(case.expected, result.stdout, snapshot.compare) if show else None,
        stderr=(_clip(result.stderr, _MAX_STDERR_BYTES)[0] or None) if show else None,
    )


def _not_run(case: TestCaseSpec) -> CaseResult:
    return CaseResult(
        name=case.name,
        verdict="not_run",
        exit_code=None,
        expected_exit_code=case.exit_code,
        duration_ms=0,
    )


def _verdict(result: SandboxResult, case: TestCaseSpec, compare: CompareMode) -> Verdict:
    if limit := _limit_verdict(result):
        return limit
    if _died_by_signal(result):
        return "runtime_error"
    if result.exit_code != case.exit_code:
        return "wrong_exit_code"
    return "passed" if outputs_match(case.expected, result.stdout, compare) else "wrong_output"


def _limit_verdict(result: SandboxResult) -> Verdict | None:
    if result.timed_out:
        return "time_limit"
    if result.oom_killed:
        return "memory_limit"
    return "output_limit" if result.output_truncated else None


def _died_by_signal(result: SandboxResult) -> bool:
    return result.exit_code is None or result.exit_code in _SIGNAL_EXITS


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
            memory_clean=_memory_clean(memory),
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


def _memory_clean(memory: MemoryResult) -> bool | None:
    """`None`: chưa đo được; không bao giờ báo "sạch" khi còn case chưa kiểm xong."""
    if memory.detected:
        return False
    return True if memory.skipped_reason is None else None


def _clip(data: bytes, limit: int) -> tuple[str, bool]:
    """Giữ phần đầu, tối đa `limit` byte UTF-8 sau khi thay byte hỏng."""
    encoded = data.decode("utf-8", errors="replace").encode("utf-8")
    return encoded[:limit].decode("utf-8", errors="ignore"), len(encoded) > limit


_SKIPPED_BUILD = BuildResult(
    ok=False, status="skipped", exit_code=None, log="", log_truncated=False
)
