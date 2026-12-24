"""Mọi biến của ai/.env.example phải tới được ai-api, ai-worker qua compose dev và có trong file mẫu.

Chỉ so tên biến, không đọc giá trị; không cần Docker.
"""

import re
from pathlib import Path

from app.settings import Settings

REPO = Path(__file__).resolve().parents[3]
AI_ENV_EXAMPLE = REPO / "ai" / ".env.example"
DEPLOY_ENV_EXAMPLE = REPO / "deploy" / ".env.example"
COMPOSE = REPO / "deploy" / "compose.dev.yml"

# MONGODB_URI ghi cứng trong anchor (mạng nội bộ của compose), bucket GridFS cố định là `documents`:
# deploy/.env.example giải thích cả hai.
COMPOSE_FIXED = {"MONGODB_URI", "GRIDFS_BUCKET"}


def example_names(path: Path) -> set[str]:
    return set(re.findall(r"^([A-Z][A-Z0-9_]*)=", path.read_text("utf-8"), re.MULTILINE))


def anchor_text() -> str:
    text = COMPOSE.read_text("utf-8")
    return text.split("x-ai-environment: &ai-environment\n", 1)[1].split("\nservices:\n", 1)[0]


def interpolated_names() -> set[str]:
    return set(re.findall(r"^\s+([A-Z][A-Z0-9_]*): \$\{", anchor_text(), re.MULTILINE))


def test_compose_passes_every_ai_variable() -> None:
    names = example_names(AI_ENV_EXAMPLE)
    assert COMPOSE_FIXED <= names
    assert sorted(names - COMPOSE_FIXED - interpolated_names()) == []
    assert re.search(r"^\s+MONGODB_URI: mongodb://", anchor_text(), re.MULTILINE)


def test_deploy_example_lists_every_ai_variable() -> None:
    missing = example_names(AI_ENV_EXAMPLE) - COMPOSE_FIXED - example_names(DEPLOY_ENV_EXAMPLE)
    assert sorted(missing) == []


def test_compose_waits_longer_than_one_review() -> None:
    # 60 s dư bằng phần load_settings chừa giữa REVIEW_DEADLINE_S và INGEST_LEASE_S.
    worker = COMPOSE.read_text("utf-8").split("\n  ai-worker:\n", 1)[1].split("\n  runner:\n", 1)[0]
    found = re.search(r"^    stop_grace_period: (\d+)s$", worker, re.MULTILINE)
    assert found and int(found[1]) >= Settings.review_deadline_s + 60
