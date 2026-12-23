"""Image S4: ghim phiên bản, và cppcheck chạy được dưới đúng các khoá của M4 (D29)."""

import re
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from runner.docker_sandbox import DEFAULT_SANDBOX_IMAGE, SANDBOX_USER, DockerSandbox
from runner.sandbox import SandboxLimits, SandboxResult, SandboxRun

DOCKERFILE = Path(__file__).parents[2] / "runner" / "static.Dockerfile"
LIMITS = SandboxLimits(
    wall_s=60,
    memory_mb=512,
    cpus=1.0,
    pids=64,
    output_bytes=1_048_576,
    file_size_bytes=1_048_577,
    tmpfs_mb=64,
)
ARGV = (
    *("cppcheck", "--xml", "--enable=warning,style,performance,portability"),
    *("--language=c++", "--std=c++17", "-q", "-I", "/work/starter", "/work/src/a.cpp"),
)
CLEAN = b'#include "a.h"\nint twice(int value) { return 2 * value; }\n'
OUT_OF_BOUNDS = b"int main() {\n    int a[2] = {0, 0};\n%s    a[5] = 1;\n    return a[0];\n}\n"


def test_static_dockerfile_is_pinned() -> None:
    lines = DOCKERFILE.read_text("utf-8").splitlines()
    assert [line for line in lines if line.startswith("FROM ")] == [f"FROM {DEFAULT_SANDBOX_IMAGE}"]
    text = "\n".join(line for line in lines if not line.startswith("#"))
    assert re.search(r"\bcppcheck=2\.17\.1-2\b", text)
    for forbidden in (":latest", "COPY", "ADD"):
        assert forbidden not in text, forbidden


def check(sandbox: DockerSandbox, source: bytes) -> SandboxResult:
    files = {"src/a.cpp": source, "starter/a.h": b"int twice(int value);\n"}
    with sandbox.workspace(files) as workspace:
        return workspace.run(SandboxRun(argv=ARGV, cwd="src", limits=LIMITS))


def error_ids(result: SandboxResult) -> list[str]:
    assert result.exit_code == 0, result
    assert not (result.timed_out or result.oom_killed or result.output_truncated), result
    return [error.attrib["id"] for error in ET.fromstring(result.stderr).iter("error")]


@pytest.mark.sandbox
def test_cppcheck_runs_under_the_sandbox_locks(live_static_sandbox: DockerSandbox) -> None:
    result = check(live_static_sandbox, CLEAN)
    root = ET.fromstring(result.stderr)
    assert root.tag == "results" and root.attrib["version"] == "2"
    assert root.find("cppcheck").attrib["version"] == "2.17.1"
    assert root.find("errors") is not None
    assert error_ids(result) == []


@pytest.mark.sandbox
@pytest.mark.parametrize(
    ("source", "wanted"),
    [
        (OUT_OF_BOUNDS % b"", "arrayIndexOutOfBounds"),
        (
            OUT_OF_BOUNDS % b"    // cppcheck-suppress arrayIndexOutOfBounds\n",
            "arrayIndexOutOfBounds",
        ),
        (b"int main() {\n    return 0;\n", "syntaxError"),
        (b"int main() {\n    int* p = new int[4];\n    p[0] = 1;\n    return 0;\n}\n", "memleak"),
    ],
    ids=["out-of-bounds", "suppressed-by-comment", "syntax", "leak"],
)
def test_cppcheck_error_ids(live_static_sandbox: DockerSandbox, source: bytes, wanted: str) -> None:
    assert wanted in error_ids(check(live_static_sandbox, source))


@pytest.mark.sandbox
def test_static_container_keeps_the_m4_locks(
    live_static_sandbox: DockerSandbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = live_static_sandbox._client
    seen: list[dict] = []
    create = client.api.create_container_from_config

    def recording(config, *args, **kwargs):
        response = create(config, *args, **kwargs)
        attrs = client.containers.get(response["Id"]).attrs
        if attrs["Config"]["Cmd"] != ["true"]:  # container nạp file không bao giờ start
            seen.append(attrs)
        return response

    monkeypatch.setattr(client.api, "create_container_from_config", recording)
    check(live_static_sandbox, CLEAN)
    [attrs] = seen
    host = attrs["HostConfig"]
    assert attrs["Config"]["User"] == SANDBOX_USER
    assert host["NetworkMode"] == "none" and host["ReadonlyRootfs"] is True
    assert host["CapDrop"] == ["ALL"] and host["SecurityOpt"] == ["no-new-privileges"]
    assert host["PidsLimit"] == LIMITS.pids
    assert host["Memory"] == host["MemorySwap"] == LIMITS.memory_mb * 1_048_576
