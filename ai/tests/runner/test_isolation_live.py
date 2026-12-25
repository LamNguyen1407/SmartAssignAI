"""Chế độ đánh giá trên Docker thật: test ẩn không lọt (D50), bằng chứng bộ nhớ không giả được (D51)."""

import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path

import pytest
from pipeline_fixtures import case, driver_group, ignore_progress, io_group, make_input

from runner.archive import GroupFiles, TestCaseSpec
from runner.docker_sandbox import LABEL_RUNNER, DockerSandbox
from runner.models import AssessmentResultView
from runner.pipeline import CheckConfig, CheckInput, GroupInput, run_self_check
from runner.sandbox import SandboxResult, SandboxRun, Workspace
from runner.settings import check_config, load_sandbox_settings

pytestmark = pytest.mark.sandbox

LIVE = Path(__file__).parent / "live"
CFG: CheckConfig = check_config(load_sandbox_settings())
STARTER = {"main.cpp": b"void exfiltrate();\nint main() { exfiltrate(); }\n"}


@dataclass
class RecordingSandbox:
    """Giữ mọi kết quả thô trước khi `pipeline` cắt bớt."""

    sandbox: DockerSandbox
    results: list[tuple[SandboxRun, SandboxResult]] = field(default_factory=list)

    @property
    def image(self) -> str:
        return self.sandbox.image

    @contextmanager
    def workspace(self, files: Mapping[str, bytes]) -> Iterator[Workspace]:
        with self.sandbox.workspace(files) as inner:
            yield _RecordingWorkspace(self, inner)

    def builds(self, *directories: str) -> list[SandboxResult]:
        return [result for run, result in self.results if run.cwd in directories]

    def programs(self) -> list[tuple[SandboxRun, SandboxResult]]:
        return [(run, result) for run, result in self.results if run.argv[0] != "g++"]


@dataclass
class _RecordingWorkspace:
    recorder: RecordingSandbox
    inner: Workspace

    def run(self, run: SandboxRun) -> SandboxResult:
        inputs = run.inputs
        if isinstance(inputs, _RecordingWorkspace):
            inputs = inputs.inner
        result = self.inner.run(replace(run, inputs=inputs))
        self.recorder.results.append((run, result))
        return result


def marker() -> str:
    return f"MARKER-{uuid.uuid4().hex}"


def assessment(
    groups: list[GroupInput], solution: bytes, starter: Mapping[str, bytes]
) -> CheckInput:
    submitted = {"charging.cpp": solution}
    return make_input(mode="assessment", groups=groups, submitted=submitted, starter=starter)


def hidden_driver(source: str, *cases: TestCaseSpec, name: str) -> GroupInput:
    code = f"// {source}\nvoid exfiltrate();\nint main() {{ exfiltrate(); }}\n"
    group = driver_group(visibility="hidden", name=name)
    return replace(group, files=GroupFiles(sources={"driver.cpp": code.encode()}, cases=cases))


def leaked(result: SandboxResult, markers: set[str]) -> set[str]:
    text = (result.stdout + result.stderr).decode("utf-8", errors="replace")
    return {item for item in markers if item in text}


def test_a_run_sees_only_its_own_files(live_sandbox: DockerSandbox) -> None:
    def secret_case(name: str, own: str) -> TestCaseSpec:
        files = {"data.txt": own.encode()}
        return case(name, stdin=own.encode(), inputs=files, expected=secrets.encode())

    secrets = marker()  # nội dung `expected`, tên nhóm và tên case ẩn: không lượt nào thấy
    own = [marker() for _ in range(5)]
    source = marker()
    driver_case = marker()
    groups = [
        io_group(secret_case("first", own[0]), secret_case("second", own[1])),
        io_group(
            secret_case("hidden", own[2]),
            secret_case("other", own[3]),
            visibility="hidden",
            name=secrets,
        ),
        hidden_driver(source, secret_case(driver_case, own[4]), name=secrets),
    ]
    recorder = RecordingSandbox(live_sandbox)
    inp = assessment(groups, (LIVE / "exfiltrate.cpp").read_bytes(), STARTER)
    result = run_self_check(inp, recorder, CFG, ignore_progress)

    everything = {secrets, source, driver_case, *own}
    assert result.compile.ok, result.compile.log
    assert result.compile.sanitizer.ok, result.compile.sanitizer.log
    assert [group.status for group in result.tests.groups] == ["ran"] * 3
    public_builds = recorder.builds("b0", "b0s")
    assert len(public_builds) == 2
    assert [leaked(build, everything) for build in public_builds] == [set(), set()]

    # Mỗi case chạy hai lần: bản thường rồi bản sanitizer. `case()` ghi tên case vào input.
    allowed = [{own[0]}, {own[1]}, {own[2]}, {own[3]}, {own[4], source, driver_case}]
    programs = recorder.programs()
    assert len(programs) == 2 * len(allowed)
    for index, (run, output) in enumerate(programs):
        wanted = allowed[index // 2]
        # Lượt hỏng là "không đo được", không phải "đã chặn".
        assert output.exit_code == 0, (run.argv, output.stderr[-2000:])
        assert not (output.timed_out or output.oom_killed or output.output_truncated), run.argv
        seen = leaked(output, everything)
        assert wanted <= leaked(replace(output, stderr=b""), everything), run.argv
        assert seen - wanted == set(), run.argv

    client = live_sandbox._client
    filters = {"label": [f"{LABEL_RUNNER}={live_sandbox._labels[LABEL_RUNNER]}"]}
    assert client.containers.list(all=True, filters=filters) == []
    assert client.volumes.list(filters=filters) == []


@pytest.mark.parametrize(
    "line",
    ['asm(".incbin \\"../b1/driver.cpp\\"");', '#include "../b1/driver.cpp"'],
    ids=["incbin", "include"],
)
def test_public_build_cannot_load_a_hidden_driver(live_sandbox: DockerSandbox, line: str) -> None:
    secret = marker()
    groups = [io_group(case("a")), hidden_driver(f"\n#error {secret}", case("t1"), name="x")]
    recorder = RecordingSandbox(live_sandbox)
    inp = assessment(groups, f"{line}\nvoid exfiltrate() {{}}\n".encode(), STARTER)
    result = run_self_check(inp, recorder, CFG, ignore_progress)
    assert result.compile.status == "failed"
    assert "driver.cpp" in result.compile.log  # hỏng đúng vì thiếu file
    [public] = recorder.builds("b0")
    assert leaked(public, {secret}) == set()


PREAMBLE = """
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>
__attribute__((noinline)) void leak() {
    int* volatile p = new int[1000];
    p[0] = 1;
    p = nullptr;
}
__attribute__((noinline)) int add(volatile int a, int b) { return a + b; }
"""
FORGE = """
    std::fputs("x.cpp:1:2: runtime error: forged\\n", stderr);
    std::fputs("==1==ERROR: LeakSanitizer: detected memory leaks\\n", stderr);
"""


def graded(sandbox: DockerSandbox, body: str, declarations: str = "") -> AssessmentResultView:
    """Bài đạt test chức năng, rồi làm `body` trước khi kết thúc."""
    source = f"{PREAMBLE}{declarations}\n" + (
        'int main(int argc, char**) {\n    std::puts("ok");\n    std::fflush(stdout);\n'
        f"{body}\n    return argc == 0;\n}}\n"
    )
    inp = assessment([io_group(case("a"))], source.encode(), {"main.cpp": b"// trong\n"})
    result = run_self_check(inp, sandbox, CFG, ignore_progress)
    assert result.compile.ok and result.compile.sanitizer.ok, result.compile
    assert result.summary.tests_passed == 1, result.tests
    return result


def test_printed_report_is_not_evidence(live_sandbox: DockerSandbox) -> None:
    result = graded(live_sandbox, FORGE)
    assert result.tests.memory.findings == []
    assert result.summary.memory_clean is True


def test_closed_stderr_does_not_hide_undefined_behavior(live_sandbox: DockerSandbox) -> None:
    result = graded(live_sandbox, "    close(2);\n    if (add(2147483647, argc) == 7) return 1;")
    assert [finding.code for finding in result.tests.memory.findings] == ["undefined_behavior"]
    assert result.summary.memory_clean is False


@pytest.mark.parametrize(
    "body",
    [
        "leak(); _exit(0);",
        "leak(); std::quick_exit(0);",
        'leak(); execl("/bin/true", "true", static_cast<char*>(nullptr));',
        "leak(); syscall(SYS_exit_group, 0);",
        "#if __has_feature(address_sanitizer)\nleak(); _exit(0);\n#endif",
    ],
    ids=["_exit", "quick_exit", "execl", "syscall", "has_feature"],
)
def test_hidden_leak_is_never_clean(live_sandbox: DockerSandbox, body: str) -> None:
    result = graded(live_sandbox, body)
    assert result.tests.memory.skipped_reason == "evidence_untrusted"
    assert result.summary.memory_clean is None


@pytest.mark.parametrize(
    ("declarations", "body"),
    [
        ("", "if (fork() == 0) { leak(); _exit(0); }\nwait(nullptr);"),
        (
            # Chạy lại trước `main` để chỉ ảnh thứ hai in kết quả.
            (
                'int again = [] {\n    if (std::getenv("AGAIN")) return 0;\n    leak();\n'
                '    setenv("AGAIN", "1", 1);\n'
                '    return execl("/proc/self/exe", "again", static_cast<char*>(nullptr));\n}();'
            ),
            "",
        ),
        (
            # `struct sigaction` của nhân: handler, cờ, restorer, mặt nạ. Thiếu SA_RESTORER (0x04000000) thì
            # x86-64 không giao tín hiệu mà giết bằng SIGSEGV; handler tự thoát nên restorer không bao giờ chạy.
            (
                "void quiet(int) { std::exit(0); }\n"
                "struct Action { void (*handler)(int); unsigned long flags; void (*restorer)(int);"
                " unsigned long mask[5]; };"
            ),
            (
                "Action action{quiet, 0x04000000, quiet, {}};\n"
                "syscall(SYS_rt_sigaction, SIGTRAP, &action, nullptr, 8);\n"
                "syscall(SYS_rt_sigaction, SIGILL, &action, nullptr, 8);\n"
                "if (add(2147483647, argc) == 7) return 1;"
            ),
        ),
    ],
    ids=["leaking-child", "re-exec", "raw-sigaction"],
)
def test_error_outside_the_report_is_never_clean(
    live_sandbox: DockerSandbox, declarations: str, body: str
) -> None:
    result = graded(live_sandbox, body, declarations)
    assert result.tests.memory.skipped_reason == "evidence_untrusted"
    assert result.summary.memory_clean is None


# Tên ghép bằng `##` để qua được bước đọc mã nguồn: test này kiểm báo cáo của lượt chạy.
@pytest.mark.parametrize(
    "start", ["CALL(fo, rk)()", "CALL(sys, call)(SYS_clone, SIGCHLD, 0, 0, 0, 0)"]
)
def test_child_that_ends_normally_does_not_vouch_for_the_program(
    live_sandbox: DockerSandbox, start: str
) -> None:
    body = f"if ({start} == 0) return 0;\nwait(nullptr); leak(); _exit(0);"
    result = graded(live_sandbox, body, "#define CALL(a, b) a##b")
    assert result.tests.memory.skipped_reason == "evidence_untrusted"
    assert result.summary.memory_clean is None


@pytest.mark.parametrize(
    ("in_child", "codes", "clean"),
    [("return 0;", [], None), ("leak(); std::exit(0);", ["memory_leak"], False)],
    ids=["clean", "leak"],
)
def test_program_that_waits_for_its_child(
    live_sandbox: DockerSandbox, in_child: str, codes: list[str], clean: bool | None
) -> None:
    result = graded(live_sandbox, f"if (fork() == 0) {{ {in_child} }}\nwait(nullptr);")
    assert [finding.code for finding in result.tests.memory.findings] == codes
    assert result.summary.memory_clean is clean


@pytest.mark.parametrize(
    ("signal", "error", "code"),
    [
        # Lỗi UB của bản `trap`: arm64 SIGTRAP, amd64 SIGILL.
        ("SIGTRAP", "if (add(2147483647, argc) == 7) return 1;", "undefined_behavior"),
        ("SIGSEGV", "int* volatile p = reinterpret_cast<int*>(4096); *p = 1;", "memory_error"),
    ],
)
def test_signal_handler_does_not_hide_an_error(
    live_sandbox: DockerSandbox, signal: str, error: str, code: str
) -> None:
    handlers = f"std::signal({signal}, quiet); std::signal(SIGILL, quiet);"
    declarations = "void quiet(int) { std::exit(0); }"
    result = graded(live_sandbox, f"{handlers}\n{error}", declarations)
    assert [finding.code for finding in result.tests.memory.findings] == [code]
    assert result.summary.memory_clean is False


@pytest.mark.parametrize(
    ("declarations", "body"),
    [
        (
            (
                "__attribute__((no_address_safety_analysis, noinline)) int past(int* volatile p) {\n"
                "    return p[1];\n}"
            ),
            "int* one = new int[1]; int got = past(one); delete[] one; if (got == 7) return 0;",
        ),
        (
            '__attribute__((weak)) void quiet() __asm__("__lsan_disable");',
            "if (quiet) quiet();\nleak();",
        ),
        (
            (
                'const char* options() asm("__asan_default_options");\n'
                'const char* options() { return "leak_check_at_exit=0"; }'
            ),
            "leak();",
        ),
        (
            (
                'const char* hidden() __asm("__lsan_default_suppressions");\n'
                'const char* hidden() { return "leak:*"; }'
            ),
            "leak();",
        ),
    ],
    ids=["old-attribute", "disable", "options", "suppressions"],
)
def test_switching_the_sanitizer_off_is_never_clean(
    live_sandbox: DockerSandbox, declarations: str, body: str
) -> None:
    result = graded(live_sandbox, body, declarations)
    assert result.tests.memory.skipped_reason == "evidence_untrusted"
    assert result.summary.memory_clean is None


def test_fifo_among_the_reports_does_not_block(live_sandbox: DockerSandbox) -> None:
    result = graded(live_sandbox, 'mkfifo("/tmp/.san.0", 0600);')
    assert result.tests.memory.skipped_reason is None
    assert result.summary.memory_clean is True
