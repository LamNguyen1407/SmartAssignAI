"""`deploy/scripts/deploy.sh`: chạy script thật trong thư mục tạm, `docker` và `sleep` giả trên PATH."""

import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

import pytest

from runner.docker_sandbox import DEFAULT_SANDBOX_IMAGE

DEPLOY = Path(__file__).parents[3] / "deploy"
A, B, C = ("a" * 40, "b" * 40, "c" * 40)
SERVICES = ["caddy", "api", "web", "ai-api", "ai-worker"]
NO_HEALTHCHECK = {"caddy", "ai-worker"}

FAKE_DOCKER = """#!/bin/bash
echo "$*" >> '{root}/argv'
echo "${IMAGE_TAG:-}" >> '{root}/tags'
last=${!#}
case " $* " in
  *" config --services "*)
    cat '{root}/services'
    [[ " $* " == *" --profile runner "* ]] && echo runner
    exit 0 ;;
  *" ps "*)
    cat '{root}/ps'
    [[ ! -f '{root}/ps.next' ]] || mv '{root}/ps.next' '{root}/ps' ;;
  *" up "*)
    if [ -f '{root}/up.hold' ]; then
      mv '{root}/up.hold' '{root}/up.held'
      while [ ! -f '{root}/up.release' ]; do /bin/sleep 0.05; done
    fi
    exit "$(cat '{root}/up.code')" ;;
  *" pull "*|*" pull") exit "$(cat '{root}/pull.code')" ;;
  *" reload "*) exit "$(cat '{root}/reload.code')" ;;
esac
"""


def row(service: str, **change: str) -> dict[str, str]:
    health = "" if service in NO_HEALTHCHECK else "healthy"
    found = {"Service": service, "State": "running", "Health": health, "Status": "Up 2 minutes"}
    return found | change


class Vm:
    def __init__(self, tmp: Path) -> None:
        self.root = tmp / "fake"
        self.home = tmp / "smartassign"
        (self.root / "bin").mkdir(parents=True)
        (self.home / "scripts").mkdir(parents=True)
        shutil.copy(DEPLOY / "scripts" / "deploy.sh", self.home / "scripts" / "deploy.sh")
        for name, text in (
            ("docker", FAKE_DOCKER.replace("{root}", str(self.root))),
            ("sleep", "#!/bin/bash\nexec /bin/sleep 0.05\n"),
        ):
            program = self.root / "bin" / name
            program.write_text(text)
            program.chmod(0o755)
        for name in ("up", "pull", "reload"):
            self.exit_code(name, 0)
        (self.root / "services").write_text("\n".join(SERVICES) + "\n")
        self.ps([row(name) for name in SERVICES])
        self.settings()

    def exit_code(self, command: str, code: int) -> None:
        (self.root / f"{command}.code").write_text(str(code))

    def ps(self, rows: list[dict[str, str]]) -> None:
        (self.root / "ps").write_text("".join(json.dumps(r) + "\n" for r in rows))

    def settings(self, **values: str) -> None:
        values = {"DEPLOY_WAIT_S": "0"} | values
        (self.home / ".env.prod").write_text("".join(f"{k}={v}\n" for k, v in values.items()))

    def environment(self, tag: str | None) -> dict[str, str]:
        env = {"PATH": f"{self.root / 'bin'}:{os.environ['PATH']}", "HOME": str(self.home)}
        if tag is not None:
            env["IMAGE_TAG"] = tag
        return env

    def deploy(self, tag: str | None = None, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [str(self.home / "scripts" / "deploy.sh"), *args],
            check=False,
            env=self.environment(tag),
            cwd="/",
            capture_output=True,
            text=True,
            timeout=60,
        )

    def argv(self) -> list[str]:
        path = self.root / "argv"
        return path.read_text().splitlines() if path.exists() else []

    def tag(self, name: str) -> str | None:
        path = self.home / f".{name}-good-tag"
        return path.read_text().strip() if path.exists() else None


@pytest.fixture
def vm(tmp_path: Path) -> Vm:
    return Vm(tmp_path)


def test_deploy_never_downs_and_requires_tag(vm: Vm) -> None:
    missing = vm.deploy()
    assert missing.returncode == 2 and "Thiếu biến IMAGE_TAG" in missing.stderr
    assert vm.argv() == []
    assert vm.deploy(A).returncode == 0
    assert not any(re.search(r"\b(down|rm|prune)\b", line) for line in vm.argv())


@pytest.mark.parametrize("tag", ["latest", "main", "a" * 7])
def test_a_tag_that_is_not_a_full_commit_is_refused(vm: Vm, tag: str) -> None:
    # Tag trôi thì "bản tốt gần nhất" không còn trỏ tới bản đã kiểm.
    assert vm.deploy(tag).returncode == 2
    assert vm.argv() == []


def test_a_missing_env_file_is_refused(vm: Vm) -> None:
    (vm.home / ".env.prod").unlink()
    result = vm.deploy(A)
    assert result.returncode == 2 and ".env.prod" in result.stderr
    assert vm.argv() == []


def test_order_is_pull_up_reload_wait(vm: Vm) -> None:
    assert vm.deploy(A).returncode == 0
    steps = [
        next(i for i, line in enumerate(vm.argv()) if word in line)
        for word in (" pull", " up -d --remove-orphans", "exec -T caddy caddy reload", " ps --all")
    ]
    assert steps == sorted(steps)
    compose = [line for line in vm.argv() if line.startswith("compose ")]
    assert all("--env-file .env.prod -f compose.prod.yml" in line for line in compose)
    assert set((vm.root / "tags").read_text().split()) == {A}


def test_an_unhealthy_worker_fails_the_deploy(vm: Vm) -> None:
    rows = [row(name) for name in SERVICES if name != "ai-worker"]
    vm.ps([*rows, row("ai-worker", State="restarting", Status="Restarting (1) 2 seconds ago")])
    result = vm.deploy(A)
    assert result.returncode == 1
    assert "ai-worker" in result.stderr and "ai-api" not in result.stderr


def test_a_worker_that_just_restarted_is_not_healthy_yet(vm: Vm) -> None:
    # Không có healthcheck và cứ vài giây lại chết: đúng lúc nhìn thì vẫn là `running`.
    rows = [row(name) for name in SERVICES if name != "ai-worker"]
    vm.ps([*rows, row("ai-worker", Status="Up 3 seconds")])
    result = vm.deploy(A)
    assert result.returncode == 1 and "ai-worker" in result.stderr


@pytest.mark.parametrize("health", ["starting", "unhealthy"])
def test_a_service_with_a_healthcheck_must_be_healthy(vm: Vm, health: str) -> None:
    vm.ps([row(name) for name in SERVICES if name != "api"] + [row("api", Health=health)])
    result = vm.deploy(A)
    assert result.returncode == 1 and "api" in result.stderr


def test_a_slow_start_is_waited_for(vm: Vm) -> None:
    vm.settings(DEPLOY_WAIT_S="30")
    (vm.root / "ps").rename(vm.root / "ps.next")
    vm.ps([row(name) for name in SERVICES if name != "api"] + [row("api", Health="starting")])
    result = vm.deploy(A)
    assert result.returncode == 0, result.stderr
    assert vm.tag("last") == A


def test_a_missing_service_fails_the_deploy(vm: Vm) -> None:
    vm.ps([row(name) for name in SERVICES if name != "web"])
    result = vm.deploy(A)
    assert result.returncode == 1 and "web" in result.stderr


def test_an_unreadable_state_fails_the_deploy(vm: Vm) -> None:
    (vm.root / "ps").write_text("not json\n")
    result = vm.deploy(A)
    assert result.returncode == 1 and "Deploy" in result.stderr
    assert vm.tag("last") is None


def test_an_unknown_service_list_fails_the_deploy(vm: Vm) -> None:
    # Danh sách rỗng mà coi là "không service nào hỏng" thì báo xong oan.
    (vm.root / "services").unlink()
    result = vm.deploy(A)
    assert result.returncode == 1
    assert vm.tag("last") is None


def test_the_last_good_tag_is_kept_on_failure(vm: Vm) -> None:
    assert vm.deploy(A).returncode == 0
    assert vm.deploy(B).returncode == 0
    vm.ps([])
    result = vm.deploy(C)
    assert result.returncode == 1
    assert f"IMAGE_TAG={B} ./scripts/deploy.sh" in result.stderr
    assert (vm.tag("last"), vm.tag("previous")) == (B, A)


def test_a_second_deploy_is_refused_while_one_runs(vm: Vm) -> None:
    (vm.root / "up.hold").touch()
    first = subprocess.Popen(
        [str(vm.home / "scripts" / "deploy.sh")],
        env=vm.environment(A),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 20
        while not (vm.root / "up.held").exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        before = vm.argv()
        for args in ((B,), (None, "rollback")):
            second = vm.deploy(*args)
            assert second.returncode == 2 and "đang chạy" in second.stderr
        assert vm.argv() == before
    finally:
        (vm.root / "up.release").touch()
        assert first.wait(timeout=30) == 0
    assert vm.tag("last") == A
    # Khoá mất theo tiến trình, không để lại gì phải dọn tay.
    assert vm.deploy(B).returncode == 0


def test_a_missing_python_is_not_called_a_running_deploy(vm: Vm) -> None:
    tools = vm.root / "tools"
    tools.mkdir()
    for name in ("bash", "dirname", "sed", "tail", "tr"):
        (tools / name).symlink_to(str(shutil.which(name)))
    result = subprocess.run(
        [str(shutil.which("bash")), str(vm.home / "scripts" / "deploy.sh")],
        check=False,
        env=vm.environment(A) | {"PATH": str(tools)},
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 2 and "python3" in result.stderr
    assert "đang chạy" not in result.stderr
    assert vm.argv() == []


def test_a_broken_lock_is_not_called_a_running_deploy(vm: Vm) -> None:
    program = vm.root / "bin" / "python3"
    program.write_text("#!/bin/bash\nexit 1\n")
    program.chmod(0o755)
    result = vm.deploy(A)
    assert result.returncode == 2 and ".deploy.lock" in result.stderr
    assert "đang chạy" not in result.stderr
    assert vm.argv() == []


def test_a_tag_file_is_never_left_empty(vm: Vm) -> None:
    assert vm.deploy(A).returncode == 0
    inode = (vm.home / ".last-good-tag").stat().st_ino
    kept = (vm.home / ".last-good-tag").open()
    assert vm.deploy(B).returncode == 0
    # Ghi file khác rồi đổi tên: file cũ còn nguyên tới lúc bị thay.
    assert kept.read().strip() == A
    kept.close()
    assert (vm.home / ".last-good-tag").stat().st_ino != inode
    assert sorted(p.name for p in vm.home.glob(".*tag*")) == [
        ".last-good-tag",
        ".previous-good-tag",
    ]


def test_a_bad_caddyfile_is_not_blamed_on_the_image(vm: Vm) -> None:
    assert vm.deploy(A).returncode == 0
    vm.exit_code("reload", 7)
    result = vm.deploy(B)
    assert result.returncode == 1 and "Caddyfile" in result.stderr
    # Lùi image không sửa được Caddyfile.
    assert "IMAGE_TAG=" not in result.stderr
    assert vm.tag("last") == A


def test_a_failed_start_shows_the_way_back(vm: Vm) -> None:
    assert vm.deploy(A).returncode == 0
    vm.exit_code("up", 7)
    result = vm.deploy(B)
    assert result.returncode == 1
    assert f"IMAGE_TAG={A} ./scripts/deploy.sh" in result.stderr
    assert vm.tag("last") == A


def test_a_failed_pull_changes_nothing(vm: Vm) -> None:
    vm.exit_code("pull", 7)
    result = vm.deploy(A)
    assert result.returncode == 1
    assert not any(" up " in line for line in vm.argv())


def test_redeploying_the_last_tag_points_back_to_the_previous_one(vm: Vm) -> None:
    assert vm.deploy(A).returncode == 0
    assert vm.deploy(B).returncode == 0
    vm.ps([])
    assert f"IMAGE_TAG={A} ./scripts/deploy.sh" in vm.deploy(B).stderr


def test_a_failed_first_deploy_says_there_is_no_way_back(vm: Vm) -> None:
    vm.ps([])
    result = vm.deploy(A)
    assert result.returncode == 1
    assert "IMAGE_TAG=" not in result.stderr and "Chưa có bản tốt" in result.stderr


def test_rollback_uses_the_previous_good_tag(vm: Vm) -> None:
    assert vm.deploy(None, "rollback").returncode == 2
    assert vm.deploy(A).returncode == 0
    assert vm.deploy(B).returncode == 0
    (vm.root / "tags").unlink()
    assert vm.deploy(None, "rollback").returncode == 0
    assert set((vm.root / "tags").read_text().split()) == {A}
    assert (vm.tag("last"), vm.tag("previous")) == (A, B)


def test_an_unknown_argument_is_refused(vm: Vm) -> None:
    assert vm.deploy(A, "rolback").returncode == 2
    assert vm.argv() == []


def test_deploying_the_same_tag_twice_keeps_the_previous_one(vm: Vm) -> None:
    for tag in (A, B, B):
        assert vm.deploy(tag).returncode == 0
    assert (vm.tag("last"), vm.tag("previous")) == (B, A)


def test_runner_is_off_unless_asked(vm: Vm) -> None:
    assert vm.deploy(A).returncode == 0
    assert not any("runner" in line for line in vm.argv())


def test_the_runner_images_are_pulled(vm: Vm) -> None:
    images = {"SANDBOX_IMAGE": "gcc:1@sha256:00", "STATIC_IMAGE": "ghcr.io/x/static:1"}
    vm.ps([row(name) for name in SERVICES] + [row("runner", Health="healthy")])
    vm.settings(RUNNER_ON_VM="1", **images)
    assert vm.deploy(A).returncode == 0
    up = next(i for i, line in enumerate(vm.argv()) if " up " in line)
    for image in images.values():
        assert vm.argv().index(f"pull {image}") < up
    assert all("--profile runner" in line for line in vm.argv() if line.startswith("compose "))

    for name in images:
        vm.settings(RUNNER_ON_VM="1", **(images | {name: ""}))
        result = vm.deploy(B)
        assert result.returncode == 2 and name in result.stderr


def test_a_missing_runner_fails_when_asked(vm: Vm) -> None:
    vm.settings(RUNNER_ON_VM="1", SANDBOX_IMAGE="g", STATIC_IMAGE="s")
    result = vm.deploy(A)
    assert result.returncode == 1 and "runner" in result.stderr


def test_the_example_names_the_pinned_gcc() -> None:
    lines = (DEPLOY / ".env.prod.example").read_text("utf-8").splitlines()
    assert lines[lines.index("SANDBOX_IMAGE=") - 1] == f"# {DEFAULT_SANDBOX_IMAGE}"
