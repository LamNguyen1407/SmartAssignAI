"""Test ẩn không lọt sang lượt chạy khác (D50), trên Docker thật với bài nộp cố tình đi tìm."""

import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path

import pytest
from pipeline_fixtures import case, driver_group, ignore_progress, io_group, make_input

from runner.archive import GroupFiles, TestCaseSpec
from runner.docker_sandbox import LABEL_RUNNER, DockerSandbox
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


def assessment(groups: list[GroupInput], solution: bytes, starter: Mapping[str, bytes]):
    inp: CheckInput = make_input(
        groups=groups, submitted={"charging.cpp": solution}, starter=starter
    )
    return replace(inp, request=inp.request.model_copy(update={"mode": "assessment"}))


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
