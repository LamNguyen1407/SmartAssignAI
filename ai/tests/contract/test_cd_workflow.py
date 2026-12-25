"""`.github/workflows/cd.yml`: chỉ phát hành commit đã qua CI, deploy đúng tag đã đẩy (P53)."""

import os
import re
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml
from test_compose_env import REPO

CD = REPO / ".github" / "workflows" / "cd.yml"
HEAD_SHA = "${{ github.event.workflow_run.head_sha }}"


@pytest.fixture(scope="module")
def workflow() -> dict[Any, Any]:
    return yaml.safe_load(CD.read_text("utf-8"))


def step(job: dict[str, Any], uses: str) -> dict[str, Any]:
    return next(s["with"] for s in job["steps"] if s.get("uses", "").startswith(f"{uses}@"))


def test_cd_waits_for_ci(workflow: dict[Any, Any]) -> None:
    # YAML 1.1 đọc khoá `on` thành True.
    ci_name = yaml.safe_load((CD.parent / "ci.yml").read_text("utf-8"))["name"]
    trigger = {"workflows": [ci_name], "types": ["completed"], "branches": ["main"]}
    assert workflow[True] == {"workflow_run": trigger}
    condition = workflow["jobs"]["images"]["if"]
    assert "github.event.workflow_run.conclusion == 'success'" in condition
    assert "github.event.workflow_run.event == 'push'" in condition
    assert "&&" in condition and "||" not in condition


def test_cd_deploys_the_tag_it_pushes(workflow: dict[Any, Any]) -> None:
    images, deploy = workflow["jobs"]["images"], workflow["jobs"]["deploy"]
    pushed = step(images, "docker/build-push-action")["tags"].splitlines()
    name = "${{ steps.name.outputs.image }}"
    assert pushed == [f"{name}:{HEAD_SHA}", f"{name}:main"]
    for job in (images, deploy):
        assert step(job, "actions/checkout")["ref"] == HEAD_SHA
    run = next(s for s in deploy["steps"] if "deploy.sh" in s.get("run", "") and "env" in s)
    assert run["env"]["IMAGE_TAG"] == HEAD_SHA
    assert deploy["needs"] == "images"


def test_cd_publishes_every_image(workflow: dict[Any, Any]) -> None:
    rows = workflow["jobs"]["images"]["strategy"]["matrix"]["include"]
    assert {r["image"] for r in rows} == {"api", "web", "ai", "runner-static"}
    for r in rows:
        assert (REPO / r["file"]).is_file() and (REPO / r["context"]).is_dir()
    web = next(r for r in rows if r["image"] == "web")
    assert web["build-args"] == "NEXT_PUBLIC_API_BASE_URL=/api"


def test_actions_are_pinned_to_commits() -> None:
    uses = re.findall(r"uses: (.+)$", CD.read_text("utf-8"), re.MULTILINE)
    assert uses
    for line in uses:
        assert re.fullmatch(r"[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+", line), line


def test_deploy_job_has_an_environment(workflow: dict[Any, Any]) -> None:
    deploy = workflow["jobs"]["deploy"]
    assert deploy["environment"] == "production"
    assert "packages" not in deploy["permissions"]


def test_deploy_is_off_until_the_owner_turns_it_on(workflow: dict[Any, Any]) -> None:
    assert workflow["jobs"]["deploy"]["if"] == "vars.DEPLOY_ENABLED == 'true'"


def test_nothing_is_published_until_the_owner_turns_it_on(workflow: dict[Any, Any]) -> None:
    # Biến riêng: deploy tay trên VM cũng cần image, nên không gộp với DEPLOY_ENABLED.
    images = workflow["jobs"]["images"]["if"]
    assert images.startswith("vars.PUBLISH_IMAGES == 'true' && ")
    assert "DEPLOY_ENABLED" not in images


def test_no_expression_is_pasted_into_a_shell_script(workflow: dict[Any, Any]) -> None:
    for job in workflow["jobs"].values():
        for s in job["steps"]:
            assert "${{" not in s.get("run", ""), s.get("name")


def test_only_the_deploy_job_waits_in_line(workflow: dict[Any, Any]) -> None:
    # Ở cấp workflow thì lượt xếp hàng sau huỷ lượt trước: commit CI xanh mà không có image.
    assert "concurrency" not in workflow
    assert "concurrency" not in workflow["jobs"]["images"]
    group = workflow["jobs"]["deploy"]["concurrency"]
    assert group == {"group": "deploy-main", "cancel-in-progress": False}


def test_the_target_is_masked_in_the_log(workflow: dict[Any, Any]) -> None:
    assert re.findall(r"vars\.\w+", CD.read_text("utf-8")) == [
        "vars.PUBLISH_IMAGES",
        "vars.DEPLOY_ENABLED",
    ]


FAKE_REMOTE = """#!/bin/bash
name=$(basename "$0")
echo "$name ${*: -2}" >> "$HOME/calls"
case "$name $*" in
  gh*) cat "$HOME/head" ;;
  ssh*" cat "*) file=${*: -1}; file=${file#cat smartassign/}; cat "$HOME/vm/$file" ;;
  ssh*deploy.sh) exit "$DEPLOY_CODE" ;;
esac
"""
SHA = "a" * 40
GATED = ("compose.base.yml", "compose.prod.yml", "caddy/Caddyfile")


class Runner:
    """Chạy các bước `run` của job deploy như GitHub, với `ssh`, `scp`, `gh` giả."""

    def __init__(self, job: dict[str, Any], home: Path) -> None:
        self.job = job
        self.home = home
        programs = home / "bin"
        programs.mkdir()
        for name in ("ssh", "scp", "gh"):
            (programs / name).write_text(FAKE_REMOTE)
            (programs / name).chmod(0o755)
        (home / "head").write_text(f"{SHA}\n")
        for name in GATED:
            copy = home / "vm" / name
            copy.parent.mkdir(parents=True, exist_ok=True)
            copy.write_bytes((REPO / "deploy" / name).read_bytes())
        self.env = {
            "PATH": f"{programs}:{os.environ['PATH']}",
            "HOME": str(home),
            "SSH_KEY": "made-up-key",
            "KNOWN_HOSTS": "host key",
            "TARGET": "deployer@vm.invalid",
            "GITHUB_REPOSITORY": "example/repo",
            "IMAGE_TAG": SHA,
            "DEPLOY_CODE": "0",
        }

    def run(self) -> tuple[str | None, str]:
        """Tên bước hỏng đầu tiên và toàn bộ output; bước `if: always()` vẫn chạy."""
        failed, output = None, ""
        for s in self.job["steps"]:
            if "run" not in s or (failed and s.get("if") != "always()"):
                continue
            result = subprocess.run(
                ["bash", "-e", "-c", s["run"]],
                check=False,
                env=self.env,
                cwd=REPO,
                capture_output=True,
                text=True,
                timeout=30,
            )
            output += result.stdout + result.stderr
            if result.returncode and not failed:
                failed = s["name"]
            if s["name"] == "Prepare SSH":
                key = self.home / ".ssh" / "id_deploy"
                assert key.stat().st_mode & 0o777 == 0o600
        return failed, output

    def calls(self) -> list[str]:
        path = self.home / "calls"
        return path.read_text().splitlines() if path.exists() else []

    def deployed(self) -> bool:
        return any("deploy.sh" in line for line in self.calls())


@pytest.fixture
def runner(workflow: dict[Any, Any], tmp_path: Path) -> Runner:
    return Runner(workflow["jobs"]["deploy"], tmp_path)


@pytest.mark.parametrize("code", ["0", "1"])
def test_deploy_reports_the_result(runner: Runner, code: str) -> None:
    runner.env["DEPLOY_CODE"] = code
    assert [s.get("name") for s in runner.job["steps"]][1:] == [
        "Stop when main has moved on",
        "Prepare SSH",
        "Stop when a gated file changed",
        "Deploy",
        "Remove the key",
    ]
    failed, output = runner.run()
    assert failed == (None if code == "0" else "Deploy")
    copy, deploy = runner.calls()[-2:]
    # bash đọc script đang chạy từ chính file đó: chép đè làm hỏng một lượt deploy tay đang chạy dở.
    assert copy.startswith("scp ") and copy.endswith(":smartassign/scripts/deploy.sh.new")
    assert "mv scripts/deploy.sh.new scripts/deploy.sh && " in deploy
    assert deploy.endswith(f"IMAGE_TAG={SHA} ./scripts/deploy.sh")
    assert "made-up-key" not in output + "".join(runner.calls())
    assert not (runner.home / ".ssh" / "id_deploy").exists()


@pytest.mark.parametrize("name", GATED)
@pytest.mark.parametrize("on_vm", ["changed", "missing"])
def test_a_changed_gated_file_stops_the_deploy(runner: Runner, name: str, on_vm: str) -> None:
    # Đổi các file này thì phải đóng 443 và chạy lại cổng kiểm: việc làm tay.
    copy = runner.home / "vm" / name
    copy.write_text("khác") if on_vm == "changed" else copy.unlink()
    failed, output = runner.run()
    assert failed == "Stop when a gated file changed"
    assert name in output and "vm.md" in output
    assert not runner.deployed()
    assert not (runner.home / ".ssh" / "id_deploy").exists()


def test_an_older_commit_does_not_replace_a_newer_one(runner: Runner) -> None:
    # Chạy lại một lượt CI cũ cũng kích hoạt CD.
    (runner.home / "head").write_text("b" * 40)
    failed, _ = runner.run()
    assert failed == "Stop when main has moved on"
    assert not runner.deployed()
