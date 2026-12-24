from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from pipeline_fixtures import (
    CASE_FILE,
    OK_OUTPUT,
    SUBMITTED,
    FakeClock,
    case,
    case_name,
    driver_group,
    ignore_progress,
    io_group,
    make_config,
    make_input,
    scripted,
)

from cpp.compile_command import SANITIZER_FLAGS
from runner.archive import GroupFiles, TestCaseSpec
from runner.models import AssessmentResultView, CaseResult
from runner.pipeline import SANITIZER_ENV, GroupInput, run_self_check
from runner.sandbox import (
    FakeSandbox,
    SandboxResult,
    SandboxRun,
    SandboxUnavailable,
    fake_result,
)

CONFIG = make_config()
DATA = Path(__file__).parent / "data"
LEAK = (DATA / "asan-leak.txt").read_bytes()
LSAN_FATAL = b"==1==LeakSanitizer has encountered a fatal error.\n"
OK = fake_result(stdout=OK_OUTPUT)

Handlers = dict[str, Callable[[SandboxRun], SandboxResult]]


def check(
    groups: list[GroupInput], handlers: Handlers, **overrides: Any
) -> tuple[AssessmentResultView, FakeSandbox]:
    sandbox = scripted(handlers)
    inp = make_input(groups=groups, **overrides)
    result = run_self_check(inp, sandbox, CONFIG, ignore_progress)
    assert sandbox.open_workspaces == 0
    return result, sandbox


def on_sanitizer(outcome: SandboxResult) -> Callable[[SandboxRun], SandboxResult]:
    """Lượt thường đạt, lượt sanitizer trả `outcome`."""
    return lambda run: outcome if is_sanitizer(run) else OK


def is_sanitizer(run: SandboxRun) -> bool:
    return run.argv[0].startswith(("/work/b0s/", "/work/b1s/"))


def case_runs(sandbox: FakeSandbox) -> list[SandboxRun]:
    return [run for run in sandbox.runs if run.argv[0] != "g++"]


def only_case(result: AssessmentResultView) -> CaseResult:
    [group] = result.tests.groups
    [item] = group.cases
    return item


def test_io_case_args_stdin_cwd() -> None:
    result, sandbox = check([io_group()], {})
    piped, piped_sanitizer, sample, sample_sanitizer = case_runs(sandbox)
    assert sample == SandboxRun(
        argv=("/work/b0/charging", "input.txt"),
        cwd="",
        limits=CONFIG.run_limits,
        stdin=None,
        writable=False,
        inputs=sample.inputs,
    )
    assert (piped.cwd, piped.stdin) == ("", "input")
    assert piped_sanitizer == SandboxRun(
        argv=("/work/b0s/charging",),
        cwd="",
        limits=CONFIG.sanitizer_limits,
        stdin="input",
        writable=False,
        env=SANITIZER_ENV,
        inputs=piped.inputs,
    )
    assert sample_sanitizer.inputs is sample.inputs
    build, *cases = sandbox.staged
    assert build.keys() >= {"b0/charging.cpp", "b0s/charging.cpp"}
    assert cases == [
        {"input": b"STDIN", CASE_FILE: b"piped"},
        {"input.txt": b"IN", CASE_FILE: b"sample"},
    ]
    [group] = result.tests.groups
    assert [(item.name, item.verdict) for item in group.cases] == [
        ("piped", "passed"),
        ("sample", "passed"),
    ]
    assert (group.status, group.passed, group.total) == ("ran", 2, 2)
    assert (group.cases[0].duration_ms, group.cases[0].stderr) == (5, None)


def test_case_without_input_files_still_has_a_directory() -> None:
    bare = TestCaseSpec("usage", (), None, {}, OK_OUTPUT, 0)
    sandbox = FakeSandbox(lambda run, files: OK)
    result = run_self_check(make_input(groups=[io_group(bare)]), sandbox, CONFIG, ignore_progress)
    assert sandbox.staged[1:] == [{".keep": b""}]
    assert case_runs(sandbox)[0].cwd == ""
    assert only_case(result).verdict == "passed"


def test_driver_case_gets_its_name() -> None:
    result, sandbox = check([io_group(case("a")), driver_group(case("t1"))], {})
    driver_run = next(run for run in case_runs(sandbox) if case_name(run) == "t1")
    assert driver_run.argv == ("/work/b1/driver", "t1")
    assert [group.passed for group in result.tests.groups] == [1, 1]


def test_expected_never_staged() -> None:
    secret = b"SECRET EXPECTED OUTPUT\n"
    _, sandbox = check(
        [io_group(case("a", expected=secret, exit_code=7, inputs={"input.txt": b"IN"}))], {}
    )
    assert len(sandbox.staged) == 2
    for staged in sandbox.staged:
        assert not [path for path in staged if path.endswith(("expected", "exit_code"))]
        assert secret not in staged.values()
        assert b"7" not in staged.values()


def test_workspaces_hold_only_their_own_files() -> None:
    def cases(marker: str) -> list[TestCaseSpec]:
        secret = f"{marker}-EXPECTED".encode()
        return [
            case(f"c{number}", stdin=f"{marker}-c{number}".encode(), expected=secret)
            for number in range(2)
        ]

    def driver(marker: str) -> GroupInput:
        sources = {"driver.cpp": f"{marker}-SOURCE".encode()}
        return replace(driver_group(), files=GroupFiles(sources=sources, cases=cases(marker)))

    markers = ["IO1", "IO2", "DRIVER1", "DRIVER2"]
    groups = [
        io_group(*cases("IO1")),
        io_group(*cases("IO2")),
        driver("DRIVER1"),
        driver("DRIVER2"),
    ]
    _, sandbox = check(groups, {})

    builds = [staged for staged in sandbox.staged if "input" not in staged]
    inputs = [staged for staged in sandbox.staged if "input" in staged]
    assert len(builds) == 3 and len(inputs) == 8
    for staged in sandbox.staged:
        text = b"\n".join(staged.values()).decode()
        assert sum(marker in text for marker in markers) <= 1
        assert "EXPECTED" not in text
    for number, staged in enumerate(builds):
        assert {path.split("/")[0] for path in staged} == {f"b{number}", f"b{number}s"}
        assert staged[f"b{number}/charging.cpp"] == SUBMITTED["charging.cpp"]
        assert not [path for path in staged if "input" in path]
    assert [staged.keys() for staged in inputs] == [{"input", CASE_FILE}] * 8
    assert len({staged["input"] for staged in inputs}) == 8
    # Lượt chạy của nhóm chỉ gắn bản dựng của chính nó.
    assert [run.argv[0] for run in case_runs(sandbox)[::4]] == [
        "/work/b0/charging",
        "/work/b0/charging",
        "/work/b1/driver",
        "/work/b2/driver",
    ]


def test_case_workspace_closes_before_the_next_case() -> None:
    open_counts: list[int] = []

    def count(run: SandboxRun) -> SandboxResult:
        open_counts.append(sandbox.open_workspaces)
        return OK

    sandbox = scripted({"a": count, "b": count, "t1": count})
    groups = [io_group(case("a"), case("b")), driver_group()]
    run_self_check(make_input(groups=groups), sandbox, CONFIG, ignore_progress)
    assert open_counts == [3] * 6  # hai bản dựng và đúng một case
    assert sandbox.open_workspaces == 0


def test_workspaces_close_on_error() -> None:
    def gone(run: SandboxRun) -> SandboxResult:
        raise SandboxUnavailable("daemon chết")

    sandbox = scripted({"b": gone})
    groups = [io_group(case("a"), case("b"), case("c")), driver_group()]
    with pytest.raises(SandboxUnavailable):
        run_self_check(make_input(groups=groups), sandbox, CONFIG, ignore_progress)
    assert [case_name(run) for run in case_runs(sandbox)] == ["a", "a", "b"]
    assert sandbox.open_workspaces == 0


@pytest.mark.parametrize(
    ("outcome", "expected_exit", "verdict"),
    [
        (fake_result(137, timed_out=True, oom_killed=True), 0, "time_limit"),
        (fake_result(137, oom_killed=True, output_truncated=True), 0, "memory_limit"),
        (fake_result(153, output_truncated=True), 0, "output_limit"),
        (fake_result(139), 0, "runtime_error"),
        (fake_result(129), 0, "runtime_error"),
        (fake_result(192), 0, "runtime_error"),
        (fake_result(None), 0, "runtime_error"),
        (fake_result(255, stdout=OK_OUTPUT), 0, "wrong_exit_code"),
        (fake_result(193, stdout=OK_OUTPUT), 0, "wrong_exit_code"),
        (fake_result(120, stdout=OK_OUTPUT), 0, "wrong_exit_code"),
        (fake_result(124, stdout=OK_OUTPUT), 0, "wrong_exit_code"),
        (fake_result(1, stdout=b"bad\n"), 0, "wrong_exit_code"),
        (fake_result(0, stdout=OK_OUTPUT), 2, "wrong_exit_code"),
        (fake_result(2, stdout=OK_OUTPUT), 2, "passed"),
        (fake_result(0, stdout=b"bad\n"), 0, "wrong_output"),
    ],
)
def test_verdict_precedence(outcome: SandboxResult, expected_exit: int, verdict: str) -> None:
    result, _ = check([io_group(case("a", exit_code=expected_exit))], {"a": lambda run: outcome})
    item = only_case(result)
    assert item.verdict == verdict
    assert (item.exit_code, item.expected_exit_code) == (outcome.exit_code, expected_exit)
    assert result.summary.tests_passed == (1 if verdict == "passed" else 0)


def test_failed_case_shows_first_difference_and_stderr() -> None:
    outcome = fake_result(stdout=b"1\n3\n", stderr=b"\xff" * 2000)
    result, _ = check([io_group(case("a", expected=b"1\n2\n"))], {"a": lambda run: outcome})
    item = only_case(result)
    assert item.diff is not None
    assert (item.diff.line, item.diff.expected, item.diff.actual) == (2, "2", "3")
    assert item.stderr is not None
    assert 1000 < len(item.stderr.encode()) <= 1024


def test_passed_case_has_no_stderr() -> None:
    outcome = fake_result(stdout=OK_OUTPUT, stderr=b"debug")
    result, _ = check([io_group(case("a"))], {"a": lambda run: outcome})
    assert (only_case(result).verdict, only_case(result).stderr) == ("passed", None)


def test_compare_mode_from_group() -> None:
    groups = [io_group(case("a"), compare="trim"), io_group(case("a"), compare="exact")]
    padded = fake_result(stdout=b"ok  \n")
    result, _ = check(groups, {"a": lambda run: padded})
    assert [group.cases[0].verdict for group in result.tests.groups] == ["passed", "wrong_output"]


def test_only_twenty_failures_detailed() -> None:
    names = [f"c{number:02}" for number in range(26)]
    wrong = fake_result(stdout=b"bad\n", stderr=b"why")
    handlers: Handlers = {name: lambda run: wrong for name in names[1:]}
    result, _ = check([io_group(*(case(name) for name in names))], handlers)
    [group] = result.tests.groups
    assert group.cases[0].verdict == "passed"
    failed = group.cases[1:]
    assert all(item.diff and item.stderr == "why" for item in failed[:20])
    assert [(item.diff, item.stderr) for item in failed[20:]] == [(None, None)] * 5


def test_sanitizer_findings_do_not_change_verdict() -> None:
    result, _ = check([io_group()], {"sample": on_sanitizer(fake_result(23, stderr=LEAK))})
    memory = result.tests.memory
    assert (memory.checked, memory.detected, memory.skipped_reason) == (True, True, None)
    [finding] = memory.findings
    assert (finding.code, finding.group_id, finding.case) == (
        "memory_leak",
        "65f0c0ffee000000000e0001",
        "sample",
    )
    assert finding.summary.startswith("Direct leak of 4000 byte(s)")
    assert result.summary.tests_passed == 2
    assert result.summary.memory_clean is False


def test_findings_are_capped() -> None:
    names = [f"c{number:02}" for number in range(60)]
    leak = on_sanitizer(fake_result(23, stderr=LEAK))
    result, _ = check([io_group(*(case(name) for name in names))], {name: leak for name in names})
    assert len(result.tests.memory.findings) == 50


@pytest.mark.parametrize(
    "broken",
    [
        fake_result(124, timed_out=True),
        fake_result(137, oom_killed=True),
        fake_result(153, output_truncated=True),
        fake_result(134),
        fake_result(None),
    ],
)
def test_incomplete_sanitizer_is_not_clean(broken: SandboxResult) -> None:
    one, _ = check([io_group()], {"sample": on_sanitizer(broken)})
    assert one.tests.memory.checked is True
    assert one.tests.memory.skipped_reason == "run_incomplete"
    assert one.summary.memory_clean is None

    both, _ = check([io_group()], {"sample": on_sanitizer(broken), "piped": on_sanitizer(broken)})
    assert (both.tests.memory.checked, both.summary.memory_clean) == (False, None)
    assert both.tests.memory.skipped_reason == "run_incomplete"

    leak = on_sanitizer(fake_result(23, stderr=LEAK))
    found, _ = check([io_group()], {"sample": on_sanitizer(broken), "piped": leak})
    assert found.tests.memory.skipped_reason == "run_incomplete"
    assert found.summary.memory_clean is False


def test_finding_of_incomplete_run_is_kept() -> None:
    crashed = fake_result(134, stderr=(DATA / "asan-overflow.txt").read_bytes())
    result, _ = check([io_group(case("a"))], {"a": on_sanitizer(crashed)})
    memory = result.tests.memory
    assert [finding.code for finding in memory.findings] == ["memory_error"]
    assert (memory.checked, memory.detected, result.summary.memory_clean) == (False, True, False)


def test_lsan_fatal_error_is_not_clean() -> None:
    fatal = on_sanitizer(fake_result(1, stderr=LSAN_FATAL))
    result, _ = check([io_group()], {"sample": fatal})
    memory = result.tests.memory
    assert (memory.checked, memory.skipped_reason) == (True, "leak_check_unavailable")
    assert (memory.detected, result.summary.memory_clean) == (False, None)


def test_leak_exit_code_without_report_is_not_clean() -> None:
    result, _ = check([io_group(case("a"))], {"a": on_sanitizer(fake_result(23))})
    memory = result.tests.memory
    assert (memory.checked, memory.skipped_reason) == (False, "run_incomplete")
    assert (memory.detected, result.summary.memory_clean) == (False, None)


@pytest.mark.parametrize(
    "outcome",
    [
        fake_result(
            1,
            stderr=b"==1==Shadow memory range interleaves with an existing memory mapping. "
            b"ASan cannot proceed correctly. ABORTING.\n",
        ),
        fake_result(1),  # chương trình đã đóng stderr trước khi có báo cáo
        fake_result(126),
        fake_result(127),
    ],
    ids=["asan-start-up", "report-lost", "not-executable", "not-found"],
)
def test_sanitizer_run_that_differs_from_the_normal_run_is_not_clean(
    outcome: SandboxResult,
) -> None:
    result, _ = check([io_group(case("a"))], {"a": on_sanitizer(outcome)})
    memory = result.tests.memory
    assert (memory.checked, memory.skipped_reason) == (False, "run_incomplete")
    assert (memory.detected, result.summary.memory_clean) == (False, None)


def test_program_that_exits_23_itself_can_be_clean() -> None:
    own_exit = fake_result(23, stdout=OK_OUTPUT)
    result, _ = check([io_group(case("a", exit_code=23))], {"a": lambda run: own_exit})
    assert result.summary.tests_passed == 1
    assert (result.tests.memory.checked, result.summary.memory_clean) == (True, True)


def test_lsan_fatal_error_with_leak_exit_code() -> None:
    fatal = on_sanitizer(fake_result(23, stderr=LSAN_FATAL))
    result, _ = check([io_group(case("a"))], {"a": fatal})
    assert result.tests.memory.skipped_reason == "leak_check_unavailable"


def test_all_clean_runs() -> None:
    result, _ = check([io_group(), driver_group()], {})
    memory = result.tests.memory
    assert (memory.checked, memory.detected, memory.skipped_reason) == (True, False, None)
    assert (memory.findings, result.summary.memory_clean) == ([], True)


def test_no_test_groups_is_not_clean() -> None:
    result, _ = check([], {})
    assert result.tests.memory.skipped_reason == "run_incomplete"
    assert (result.tests.memory.checked, result.summary.memory_clean) == (False, None)


@pytest.mark.parametrize("limit", ["timed_out", "oom_killed", "output_truncated"])
def test_limit_verdict_skips_sanitizer_run(limit: str) -> None:
    outcome = fake_result(137, **{limit: True})
    result, sandbox = check([io_group()], {"piped": lambda run: outcome})
    assert [case_name(run) for run in case_runs(sandbox) if is_sanitizer(run)] == ["sample"]
    assert result.tests.memory.skipped_reason == "run_incomplete"
    assert result.summary.memory_clean is None


def test_deadline_stops_before_next_case() -> None:
    clock = FakeClock()

    def slow(run: SandboxRun) -> SandboxResult:
        clock.now += CONFIG.job_timeout_s
        return OK

    sandbox = scripted({"a": slow})
    result = run_self_check(
        make_input(groups=[io_group(case("a"), case("b"), case("c"))]),
        sandbox,
        CONFIG,
        ignore_progress,
        clock=clock,
    )
    assert [run.argv[0] for run in case_runs(sandbox)] == ["/work/b0/charging"]
    assert [staged.get(CASE_FILE) for staged in sandbox.staged] == [None, b"a"]
    [group] = result.tests.groups
    assert [item.verdict for item in group.cases] == ["passed", "not_run", "not_run"]
    skipped = group.cases[1]
    assert (skipped.exit_code, skipped.duration_ms, skipped.diff) == (None, 0, None)
    assert (group.status, group.passed) == ("ran", 1)
    assert (result.summary.tests_passed, result.summary.tests_total) == (1, 3)
    assert (result.tests.memory.checked, result.summary.memory_clean) == (False, None)


@pytest.mark.parametrize("directory", ["b0s", "b1s"])
def test_sanitizer_build_failure(directory: str) -> None:
    result, sandbox = check(
        [io_group(), driver_group()], {directory: lambda run: fake_result(1, stderr=b"no asan")}
    )
    assert result.tests.memory.skipped_reason == "sanitizer_build_failed"
    assert result.tests.memory.checked is True
    assert result.summary.memory_clean is None
    assert result.summary.compile_ok is True
    assert result.summary.tests_passed == 3
    assert not [run for run in case_runs(sandbox) if run.argv[0].startswith(f"/work/{directory}/")]


def test_sanitizer_build_failure_of_the_only_build() -> None:
    result, _ = check([io_group()], {"b0s": lambda run: fake_result(1)})
    memory = result.tests.memory
    assert (memory.checked, memory.skipped_reason) == (False, "sanitizer_build_failed")
    assert result.summary.tests_passed == 2


def test_driver_build_failure_skips_group() -> None:
    result, sandbox = check(
        [driver_group(), io_group()], {"b1": lambda run: fake_result(1, stderr=b"undefined")}
    )
    driver, io = result.tests.groups
    assert (driver.status, driver.skipped_reason) == ("skipped", "build_failed")
    assert driver.build is not None
    assert (driver.build.status, driver.build.log) == ("failed", "undefined")
    assert (driver.total, driver.cases) == (1, [])
    assert (io.status, io.passed) == ("ran", 2)
    assert "b1s" not in [run.cwd for run in sandbox.runs]
    assert result.tests.memory.skipped_reason == "run_incomplete"


def test_progress_after_every_container() -> None:
    stages: list[str] = []
    sandbox = scripted({})
    run_self_check(make_input(), sandbox, CONFIG, stages.append)
    assert stages == ["rules", "compile", "compile", "compile"] + ["tests"] * 5
    assert len(sandbox.runs) == 6


def test_summary_and_environment() -> None:
    groups = [io_group(), driver_group(case("t1"), case("t2"))]
    result, sandbox = check(groups, {"b1": lambda run: fake_result(1)})
    assert (result.summary.tests_passed, result.summary.tests_total) == (2, 4)
    environment = result.environment
    assert environment.image == sandbox.image
    assert (environment.run_time_limit_ms, environment.run_memory_mb) == (1000, 256)
    assert (environment.output_limit_bytes, environment.sanitizer_time_factor) == (1_048_576, 3)
    dumped = result.model_dump(by_alias=True, mode="json")
    assert AssessmentResultView.model_validate(dumped) == result


EXIT_STATS = b"AddressSanitizer exit stats:\nStats: 0M malloced\n"
CLEAN = fake_result(stdout=OK_OUTPUT, stderr=EXIT_STATS)
TRAP = (
    b"==9==ERROR: AddressSanitizer: TRAP on unknown address 0x1 (pc 0x1 T0)\n"
    b"SUMMARY: AddressSanitizer: TRAP /work/b0s/charging.cpp:33 in f()\n"
)


def assess(
    outcomes: dict[str, SandboxResult], *, source: bytes = SUBMITTED["charging.cpp"], **extra: Any
) -> tuple[AssessmentResultView, FakeSandbox]:
    """Chế độ đánh giá; `outcomes`: kết quả lượt sanitizer của từng case."""
    handlers: Handlers = {name: on_sanitizer(outcome) for name, outcome in outcomes.items()}
    submitted = {"charging.cpp": source, **extra}
    group = io_group(*(case(name) for name in outcomes))
    return check([group], handlers, submitted=submitted, mode="assessment")


def test_assessment_reads_only_the_sanitizer_report() -> None:
    result, sandbox = assess({"a": CLEAN})
    plain_build, sanitizer_build = (run for run in sandbox.runs if run.argv[0] == "g++")
    assert sanitizer_build.argv == (
        *plain_build.argv,
        *SANITIZER_FLAGS,
        "-fsanitize-undefined-trap-on-error",
    )
    plain, sanitized = case_runs(sandbox)
    assert (plain.report_only, plain.env) == (False, {})
    assert sanitized.report_only is True
    assert sanitized.env == {
        "ASAN_OPTIONS": (
            "detect_leaks=1:abort_on_error=0:allocator_may_return_null=1:"
            "handle_sigill=2:handle_sigtrap=2:handle_segv=2:handle_sigbus=2:handle_sigfpe=2:"
            "atexit=1:log_path=/tmp/.san"
        ),
        "LSAN_OPTIONS": "exitcode=23:log_path=/tmp/.san",
    }
    memory = result.tests.memory
    assert (memory.checked, memory.detected, memory.skipped_reason) == (True, False, None)
    assert (result.mode, result.summary.memory_clean) == ("assessment", True)


def test_self_check_still_reads_stderr() -> None:
    _, sandbox = check([io_group(case("a"))], {})
    assert not [run for run in sandbox.runs if run.report_only]
    assert "-fsanitize-undefined-trap-on-error" not in sandbox.runs[1].argv
    source = b"void f() { __lsan_disable(); }\n"
    result, _ = check([io_group(case("a"))], {}, submitted={"charging.cpp": source})
    assert (result.tests.memory.skipped_reason, result.summary.memory_clean) == (None, True)


@pytest.mark.parametrize(
    ("outcome", "reason", "clean"),
    [
        # Thoát 0 mà không có dấu hiệu kết thúc bình thường: `_exit`, `exec*`, `syscall`.
        (fake_result(stdout=OK_OUTPUT), "evidence_untrusted", None),
        (fake_result(1), "evidence_untrusted", None),
        # Kết thúc bình thường nhưng mã thoát khác lượt thường: không phải cùng một lượt chạy.
        (fake_result(3, stderr=EXIT_STATS), "run_incomplete", None),
        (fake_result(124, timed_out=True), "run_incomplete", None),
        (fake_result(124, stderr=EXIT_STATS, timed_out=True), "run_incomplete", None),
        (fake_result(23), "run_incomplete", None),
        # Bản thường thoát 0: mã 23 là của sanitizer dù báo cáo có dòng thống kê.
        (fake_result(23, stderr=EXIT_STATS), "run_incomplete", None),
        (fake_result(132), "run_incomplete", None),
        (fake_result(133), "run_incomplete", None),
        (fake_result(1, stderr=LSAN_FATAL), "leak_check_unavailable", None),
        (fake_result(23, stderr=LEAK), None, False),
        (fake_result(23, stderr=TRAP), None, False),
        # Mẫu của UBSan không có trong báo cáo thật nên không bao giờ là bằng chứng.
        (fake_result(stderr=b"x.cpp:1:2: runtime error: forged\n" + EXIT_STATS), None, True),
    ],
)
def test_graded_evidence(outcome: SandboxResult, reason: str | None, clean: bool | None) -> None:
    result, _ = assess({"a": outcome, "b": CLEAN})
    memory = result.tests.memory
    assert (memory.skipped_reason, result.summary.memory_clean) == (reason, clean)
    assert (memory.checked, memory.detected) == (True, clean is False)


def test_untrusted_run_alone_is_not_a_check() -> None:
    result, _ = assess({"a": fake_result(stdout=OK_OUTPUT)})
    memory = result.tests.memory
    assert (memory.checked, memory.skipped_reason) == (False, "evidence_untrusted")


def test_program_that_exits_23_itself_when_graded() -> None:
    def graded(stderr: bytes) -> AssessmentResultView:
        own_exit = fake_result(23, stdout=OK_OUTPUT, stderr=stderr)
        group = io_group(case("a", exit_code=23))
        return check([group], {"a": lambda run: own_exit}, mode="assessment")[0]

    assert graded(EXIT_STATS).summary.memory_clean is True
    assert graded(b"").tests.memory.skipped_reason == "evidence_untrusted"


def test_interference_is_never_clean() -> None:
    source = b"void f() { __lsan_disable(); }\n"
    result, _ = assess({"a": CLEAN}, source=source)
    memory = result.tests.memory
    assert (memory.detected, memory.skipped_reason) == (False, "evidence_untrusted")
    assert result.summary.memory_clean is None

    found, _ = assess({"a": fake_result(23, stderr=LEAK)}, source=source)
    assert found.tests.memory.skipped_reason == "evidence_untrusted"
    assert found.summary.memory_clean is False


def test_interference_is_read_only_from_submit_files() -> None:
    # File ngoài danh sách nộp không được biên dịch.
    result, _ = assess({"a": CLEAN}, **{"notes.cpp": b"void f() { __lsan_disable(); }\n"})
    assert result.summary.memory_clean is True


def test_untrusted_comes_after_sanitizer_build_failed_and_before_run_incomplete() -> None:
    timed_out = fake_result(124, timed_out=True)
    result, _ = assess({"a": fake_result(stdout=OK_OUTPUT), "b": timed_out})
    assert result.tests.memory.skipped_reason == "evidence_untrusted"
    broken, _ = check(
        [io_group(case("a"))],
        {"b0s": lambda run: fake_result(1)},
        submitted={"charging.cpp": b"void f() { __lsan_disable(); }\n"},
        mode="assessment",
    )
    assert broken.tests.memory.skipped_reason == "sanitizer_build_failed"
