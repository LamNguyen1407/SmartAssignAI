"""Compose prod: mỗi service một file env, chỉ gồm tên nó đọc (P53); cờ an toàn là hằng (P49).

Đọc YAML và file mẫu dạng chữ, không gọi Docker, không mở file env thật.
"""

import re
from typing import Any

import pytest
import yaml
from test_compose_env import REPO, example_names

from app.settings import load_settings

DEPLOY = REPO / "deploy"
TEMPLATES = {name: DEPLOY / "env" / f"{name}.env.example" for name in ("api", "ai", "runner")}

API_CONSTANTS = {
    "NODE_ENV": "production",
    "COOKIE_SECURE": "true",
    "TRUST_PROXY_HOPS": "1",
    "CHAT_QUOTA_EXEMPT_ROLES": "lecture,admin",
    "AUTH_IP_LIMIT_PER_MINUTE": "120",
    "SIGNUP_IP_LIMIT_PER_HOUR": "200",
    "AUTH_ACCOUNT_LIMIT_PER_MINUTE": "10",
    "CHAT_USER_LIMIT_PER_MINUTE": "20",
    "CHAT_IP_LIMIT_PER_MINUTE": "600",
    "AI_SERVICE_URL": "http://ai-api:8100",
}
RUNNER_FIXED = {"DOCKER_HOST", "RUNNER_ID", "SANDBOX_IMAGE", "STATIC_IMAGE"}
ENV_FILES = {
    "caddy": [],
    "web": [],
    "api": ["env/api.env"],
    "ai-api": ["env/ai.env"],
    "ai-worker": ["env/ai.env"],
    "runner": ["env/runner.env"],
}
IDENTITY_SECRETS = {"JWT_SECRET", "MAIL_PASS", "USER_REF_SECRET", "STUDENT_REF_SECRET"}
MODEL_KEYS = {"GEMINI_API_KEY", "GROQ_API_KEY", "LANGFUSE_SECRET_KEY"}


def services(name: str) -> dict[str, Any]:
    return yaml.safe_load((DEPLOY / name).read_text("utf-8"))["services"]


def received_names(service: str) -> set[str]:
    """Mọi tên biến mà container của service nhận: `environment` cộng file env."""
    config = services("compose.prod.yml")[service]
    names = set(config.get("environment", {}))
    for env_file in config.get("env_file", []):
        names |= example_names(DEPLOY / f"{env_file['path']}.example")
    return names


def test_each_service_gets_only_its_names() -> None:
    assert example_names(TEMPLATES["api"]) == (
        example_names(REPO / "backend" / ".env.example") - set(API_CONSTANTS) - {"PORT"}
    )
    ai = example_names(REPO / "ai" / ".env.example")
    assert example_names(TEMPLATES["ai"]) == {
        name for name in ai if not name.startswith("FAKE_LLM_") and name != "GRIDFS_BUCKET"
    }
    dev_runner = set(services("compose.dev.yml")["runner"]["environment"])
    assert example_names(TEMPLATES["runner"]) == dev_runner - RUNNER_FIXED
    assert received_names("runner") == dev_runner


def test_each_service_reads_its_own_env_file() -> None:
    found = {name: s.get("env_file", []) for name, s in services("compose.prod.yml").items()}
    # `raw`: không thì compose nội suy `$` trong giá trị và chép một phần secret vào thông báo của nó.
    assert found == {
        name: [{"path": path, "format": "raw"} for path in paths]
        for name, paths in ENV_FILES.items()
    }


@pytest.mark.parametrize(
    ("service", "forbidden"),
    [
        ("caddy", IDENTITY_SECRETS | MODEL_KEYS | {"AI_SERVICE_TOKEN", "MONGODB_URI"}),
        ("web", IDENTITY_SECRETS | MODEL_KEYS | {"AI_SERVICE_TOKEN", "MONGODB_URI"}),
        ("api", MODEL_KEYS),
        ("ai-api", IDENTITY_SECRETS),
        ("ai-worker", IDENTITY_SECRETS),
        ("runner", IDENTITY_SECRETS | MODEL_KEYS | {"AI_SERVICE_TOKEN"}),
    ],
)
def test_no_service_gets_another_services_secret(service: str, forbidden: set[str]) -> None:
    assert received_names(service) & forbidden == set()


def test_runner_template_asks_for_the_low_privilege_user() -> None:
    lines = TEMPLATES["runner"].read_text("utf-8").splitlines()
    assert "ít quyền" in lines[lines.index("MONGODB_URI=") - 1]


def test_constants_are_not_in_the_template() -> None:
    assert example_names(TEMPLATES["api"]) & set(API_CONSTANTS) == set()
    assert example_names(TEMPLATES["runner"]) & RUNNER_FIXED == set()


def test_prod_constants_are_set() -> None:
    # Là hằng chứ không phải `${…}`: để trống trên VM thì cookie mất `Secure`, cả trang chung một IP.
    assert services("compose.prod.yml")["api"]["environment"] == API_CONSTANTS


def test_prod_refuses_an_empty_site_address() -> None:
    environment = services("compose.prod.yml")["caddy"]["environment"]
    # Mặc định `:80` của compose.base.yml sẽ chạy HTTP trần trên VM mà không báo gì.
    for name in ("SITE_ADDRESS", "ACME_EMAIL"):
        assert environment[name].startswith(f"${{{name}:?")


@pytest.mark.parametrize("path", [*TEMPLATES.values(), DEPLOY / ".env.prod.example"])
def test_templates_have_no_values(path: Any) -> None:
    assert re.findall(r"^[^#\s][^=]*=.+$", path.read_text("utf-8"), re.MULTILINE) == []


def test_no_template_asks_for_quotes() -> None:
    # Với `format: raw` dấu nháy là một phần của giá trị.
    for path in TEMPLATES.values():
        assert "bọc trong nháy" not in path.read_text("utf-8")


def test_the_mail_variables_are_marked_as_required_together() -> None:
    # Trống SMTP_HOST thì backend gửi tài khoản mail tới một dịch vụ thử nghiệm của bên thứ ba.
    lines = TEMPLATES["api"].read_text("utf-8").splitlines()
    first = lines.index("SMTP_HOST=")
    assert lines[first : first + 4] == ["SMTP_HOST=", "SMTP_PORT=", "MAIL_USER=", "MAIL_PASS="]
    assert "Bắt buộc cả bốn" in lines[first - 1]
    # Tài khoản SMTP không phải lúc nào cũng là một địa chỉ mail.
    assert lines[first + 5] == "MAIL_FROM=" and "MAIL_USER" in lines[first + 4]


def test_prod_ai_defaults_to_the_real_model() -> None:
    env = dict.fromkeys(example_names(TEMPLATES["ai"]), "")
    env |= {"AI_SERVICE_TOKEN": "t" * 32, "MONGODB_URI": "mongodb://x", "MONGODB_DB": "x"}
    env |= {"GEMINI_API_KEY": "made-up", "GROQ_API_KEY": "made-up"}
    assert load_settings(env).llm_provider == "real"


def test_interpolated_names_are_all_in_the_prod_template() -> None:
    text = (DEPLOY / "compose.prod.yml").read_text("utf-8")
    text += (DEPLOY / "compose.base.yml").read_text("utf-8")
    used = set(re.findall(r"\$\{([A-Z_]+)", text))
    listed = example_names(DEPLOY / ".env.prod.example")
    # IMAGE_TAG do lần deploy đưa vào, không nằm trong file.
    assert used - {"IMAGE_TAG"} == listed - {"DEPLOY_WAIT_S", "RUNNER_ON_VM"}
