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


def test_every_copied_file_exists(workflow: dict[Any, Any]) -> None:
    text = "\n".join(s.get("run", "") for s in workflow["jobs"]["deploy"]["steps"])
    copied = set(re.findall(r"\bdeploy/([\w./-]+)", text))
    assert copied == {
        "compose.base.yml",
        "compose.prod.yml",
        "caddy/Caddyfile",
        "scripts/deploy.sh",
    }
    for path in copied:
        assert (REPO / "deploy" / path).is_file()


FAKE_REMOTE = """#!/bin/bash
echo "$(basename "$0") ${*: -2}" >> "$HOME/calls"
[[ "$*" != *deploy.sh || "$(basename "$0")" != ssh ]] || exit "$DEPLOY_CODE"
"""


@pytest.mark.parametrize("code", [0, 1])
def test_deploy_steps_copy_first_and_report_the_result(
    workflow: dict[Any, Any], tmp_path: Path, code: int
) -> None:
    programs = tmp_path / "bin"
    programs.mkdir()
    for name in ("ssh", "scp"):
        (programs / name).write_text(FAKE_REMOTE)
        (programs / name).chmod(0o755)
    env = {
        "PATH": f"{programs}:{os.environ['PATH']}",
        "HOME": str(tmp_path),
        "SSH_KEY": "made-up-key",
        "KNOWN_HOSTS": "host key",
        "TARGET": "deployer@vm.invalid",
        "IMAGE_TAG": "a" * 40,
        "DEPLOY_CODE": str(code),
    }
    results = {}
    for s in workflow["jobs"]["deploy"]["steps"]:
        if "run" in s:
            results[s["name"]] = subprocess.run(
                ["bash", "-e", "-c", s["run"]],
                check=False,
                env=env,
                cwd=REPO,
                capture_output=True,
                text=True,
                timeout=30,
            )
        if s.get("name") == "Prepare SSH":
            key = tmp_path / ".ssh" / "id_deploy"
            assert key.stat().st_mode & 0o777 == 0o600
    assert results["Prepare SSH"].returncode == 0
    assert results["Copy the compose files and deploy"].returncode == code
    assert not key.exists()
    calls = (tmp_path / "calls").read_text()
    lines = calls.splitlines()
    assert "mkdir -p" in lines[0]
    assert lines[-1].endswith(f"IMAGE_TAG={'a' * 40} ./scripts/deploy.sh")
    assert [line.split()[0] for line in lines] == ["ssh", "scp", "scp", "scp", "ssh"]
    assert "made-up-key" not in calls + "".join(r.stdout + r.stderr for r in results.values())
