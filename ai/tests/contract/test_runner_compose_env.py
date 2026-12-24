"""Service `runner` của compose dev: đủ biến, ít quyền, không token hay key (chỉ mục M4: D12, D13).

Đọc compose dạng chữ, chỉ so tên biến; không cần Docker.
"""

import re

from test_compose_env import COMPOSE, DEPLOY_ENV_EXAMPLE, REPO, example_names

from runner.worker import SHUTDOWN_S

RUNNER_ENV_EXAMPLE = REPO / "ai" / "runner" / ".env.example"
# Bucket GridFS cố định là `documents` ở cả hai phía.
FIXED = {"GRIDFS_BUCKET"}


def runner_block() -> str:
    text = COMPOSE.read_text("utf-8")
    found = re.search(r"^  runner:\n((?:    .*\n|\n)+)", text, re.MULTILINE)
    assert found, "compose chưa có service runner"
    return found[1]


def test_compose_passes_every_runner_variable() -> None:
    names = example_names(RUNNER_ENV_EXAMPLE)
    assert {"MONGODB_URI", "DOCKER_HOST", "RUNNER_ID"} | FIXED <= names
    environment = runner_block().split("    environment:\n", 1)[1]
    passed = set(re.findall(r"^      ([A-Z][A-Z0-9_]*): ", environment, re.MULTILINE))
    assert sorted(names - FIXED - passed) == []


def test_deploy_example_lists_every_runner_variable() -> None:
    # DOCKER_HOST của service cố định trong compose; máy dev đổi DOCKER_SOCKET.
    missing = example_names(RUNNER_ENV_EXAMPLE) - FIXED - {"MONGODB_URI", "DOCKER_HOST"}
    missing |= {"DOCKER_SOCKET"}
    assert sorted(missing - example_names(DEPLOY_ENV_EXAMPLE)) == []


def test_runner_is_opt_in_and_locked_down() -> None:
    block = runner_block()
    for line in (
        'profiles: ["runner"]',
        "read_only: true",
        'cap_drop: ["ALL"]',
        'security_opt: ["no-new-privileges:true"]',
        "mem_limit: 768m",
    ):
        assert f"    {line}\n" in block, line
    assert "ports:" not in block
    assert "privileged:" not in block


def test_runner_has_a_fixed_id_and_a_healthcheck() -> None:
    block = runner_block()
    # RUNNER_ID rỗng thì lấy hostname, đổi mỗi lần tạo lại container: đồ cũ không ai dọn.
    assert "      RUNNER_ID: ${RUNNER_ID:-compose}\n" in block
    assert '    healthcheck:\n      test: ["CMD", "python", "-m", "runner", "health"]\n' in block


def test_runner_gets_no_token_or_llm_key() -> None:
    block = runner_block()
    for forbidden in ("AI_SERVICE_TOKEN", "API_KEY", "SECRET", "*ai-environment", "env_file"):
        assert forbidden not in block, forbidden


def test_compose_waits_longer_than_the_runner_shutdown() -> None:
    found = re.search(r"^    stop_grace_period: (\d+)s$", runner_block(), re.MULTILINE)
    assert found and int(found[1]) > SHUTDOWN_S
