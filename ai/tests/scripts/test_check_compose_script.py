"""`deploy/scripts/check-compose.sh`: chạy script thật với `docker` giả trên PATH, cần `bash` và `jq`."""

import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml

DEPLOY = Path(__file__).parents[3] / "deploy"
SCRIPT = DEPLOY / "scripts" / "check-compose.sh"
BACKEND_ENV_EXAMPLE = DEPLOY.parent / "backend" / ".env.example"
MARKER = "marker-7f3a"

FAKE_DOCKER = """#!/bin/bash
case " $* " in
  *" --help "*) echo "      {flag}   Do not resolve"; exit 0 ;;
esac
printf '%s\\n' "$*" >> '{logs}/argv'
env >> '{logs}/env'
while [ $# -gt 0 ]; do
  if [ "$1" = -f ]; then cat "{logs}/$(basename "$2").json"; exit 0; fi
  shift
done
exit 9
"""


def backend_names() -> list[str]:
    text = BACKEND_ENV_EXAMPLE.read_text("utf-8")
    names = re.findall(r"^([A-Z][A-Z0-9_]*)=", text, re.MULTILINE)
    return sorted(set(names) - {"PORT", "NODE_ENV"})


def port(target: int, published: str, host_ip: str | None = None) -> dict[str, Any]:
    found = {"mode": "ingress", "target": target, "published": published, "protocol": "tcp"}
    return found | ({"host_ip": host_ip} if host_ip else {})


def ai_services() -> dict[str, Any]:
    """Phần dev và prod phải giống nhau."""
    return {
        "ai-api": {"mem_limit": "768", "healthcheck": {"test": ["CMD", "x"]}},
        "ai-worker": {
            "command": ["python", "-m", "jobs.worker"],
            "mem_limit": "1536",
            "stop_grace_period": "3m0s",
        },
        "runner": {
            "profiles": ["runner"],
            "command": ["python", "-m", "runner"],
            "user": "0:0",
            "read_only": True,
            "tmpfs": ["/tmp"],
            "cap_drop": ["ALL"],
            "security_opt": ["no-new-privileges:true"],
            "mem_limit": "768",
            "stop_grace_period": "2m0s",
            "healthcheck": {"test": ["CMD", "y"]},
        },
    }


def good_dev() -> dict[str, Any]:
    ai = ai_services()
    ai["ai-api"]["environment"] = {"AI_SERVICE_TOKEN": MARKER}
    ai["ai-api"]["ports"] = [port(8100, "8100", "127.0.0.1")]
    return {
        "name": "smartassign-dev",
        "x-ai-environment": {"AI_SERVICE_TOKEN": MARKER},
        "services": ai
        | {
            "mongo": {"ports": [port(27017, "27017", "127.0.0.1")]},
            "caddy": {"profiles": ["stack"], "ports": [port(80, "8080", "127.0.0.1")]},
            "api": {"profiles": ["stack"], "environment": dict.fromkeys(backend_names(), MARKER)},
            "web": {"profiles": ["stack"]},
        },
    }


def good_prod() -> dict[str, Any]:
    found: dict[str, Any] = ai_services()
    socket = "/var/run/docker.sock"
    found["runner"]["volumes"] = [{"type": "bind", "source": socket, "target": socket}]
    for service in found.values():
        service["image"] = "ghcr.io/example/smartassign-ai:check"
    volumes = [
        {"type": "bind", "source": str(DEPLOY / "caddy"), "target": "/etc/caddy"},
        {"type": "volume", "source": "caddy_data", "target": "/data"},
    ]
    ports = [port(80, "80"), port(443, "443"), port(443, "443") | {"protocol": "udp"}]
    found["caddy"] = {
        "image": "caddy:2.11.9",
        "ports": ports,
        "volumes": volumes,
        "cap_add": ["NET_BIND_SERVICE"],
        "security_opt": ["no-new-privileges:true"],
    }
    found["api"] = {
        "image": "ghcr.io/example/smartassign-api:check",
        "environment": {"NODE_ENV": MARKER},
    }
    found["web"] = {"image": "ghcr.io/example/smartassign-web:check"}
    return {"name": "smartassign", "services": found}


class Bench:
    def __init__(self, tmp: Path) -> None:
        self.logs = tmp / "logs"
        self.bin = tmp / "bin"
        self.logs.mkdir()
        self.bin.mkdir()
        self.dev = good_dev()
        self.prod = good_prod()
        self.flag = "--no-env-resolution"

    def run(self) -> subprocess.CompletedProcess[str]:
        docker = self.bin / "docker"
        docker.write_text(
            FAKE_DOCKER.replace("{logs}", str(self.logs)).replace("{flag}", self.flag)
        )
        docker.chmod(0o755)
        (self.logs / "compose.dev.yml.json").write_text(json.dumps(self.dev))
        (self.logs / "compose.prod.yml.json").write_text(json.dumps(self.prod))
        env = os.environ | {"PATH": f"{self.bin}:{os.environ['PATH']}", "JWT_SECRET": MARKER}
        return subprocess.run(
            ["bash", str(SCRIPT)], check=False, env=env, capture_output=True, text=True, timeout=60
        )

    def log(self, name: str) -> str:
        return (self.logs / name).read_text()


@pytest.fixture
def bench(tmp_path: Path) -> Bench:
    return Bench(tmp_path)


def test_a_good_compose_passes(bench: Bench) -> None:
    result = bench.run()
    assert result.returncode == 0, result.stderr


def test_check_compose_never_reads_env_values(bench: Bench) -> None:
    result = bench.run()
    argv = bench.log("argv").splitlines()
    assert argv and all("--env-file /dev/null" in line for line in argv)
    assert all("--no-env-resolution" in line for line in argv)
    assert MARKER not in bench.log("env")
    assert MARKER not in result.stdout + result.stderr


def test_environment_values_are_dropped_first(bench: Bench) -> None:
    del bench.dev["services"]["api"]["environment"]["JWT_SECRET"]
    bench.dev["services"]["ai-api"]["ports"] = [port(8100, "8100")]
    result = bench.run()
    assert result.returncode == 1
    assert "ai-api" in result.stderr and "JWT_SECRET" in result.stderr
    assert MARKER not in result.stdout + result.stderr


@pytest.mark.parametrize("host_ip", [None, "0.0.0.0"])
def test_a_public_port_fails(bench: Bench, host_ip: str | None) -> None:
    bench.dev["services"]["mongo"]["ports"] = [port(27017, "27017", host_ip)]
    result = bench.run()
    assert result.returncode == 1
    assert "mongo" in result.stderr
    assert "environment" not in result.stdout + result.stderr


def test_a_stack_service_without_its_profile_fails(bench: Bench) -> None:
    del bench.dev["services"]["web"]["profiles"]
    result = bench.run()
    assert result.returncode == 1 and "web" in result.stderr


def test_an_env_file_on_the_dev_api_fails(bench: Bench) -> None:
    bench.dev["services"]["api"]["env_file"] = [{"path": "/x/.env"}]
    result = bench.run()
    assert result.returncode == 1 and "api" in result.stderr


def test_a_runner_without_cap_drop_fails(bench: Bench) -> None:
    del bench.prod["services"]["runner"]["cap_drop"]
    result = bench.run()
    assert result.returncode == 1
    assert "runner" in result.stderr and "cap_drop" in result.stderr


def test_a_second_public_service_fails(bench: Bench) -> None:
    bench.prod["services"]["ai-api"]["ports"] = [port(8100, "8100")]
    result = bench.run()
    assert result.returncode == 1 and "ai-api" in result.stderr


@pytest.mark.parametrize(
    ("service", "change"),
    [
        ("web", {"image": "ghcr.io/example/smartassign-web:latest"}),
        ("web", {"image": "localhost:5000/smartassign-web"}),
        ("api", {"build": {"context": "../backend"}}),
        ("caddy", {"volumes": []}),
        ("runner", {"profiles": []}),
        ("api", {"volumes": [{"type": "bind", "source": "/var/run/docker.sock", "target": "/s"}]}),
        ("web", {"volumes": [{"type": "bind", "source": "/", "target": "/host"}]}),
        ("runner", {"privileged": True}),
        ("caddy", {"network_mode": "host"}),
        ("ai-api", {"pid": "host"}),
        ("web", {"cap_add": ["SYS_ADMIN"]}),
        ("caddy", {"cap_add": ["NET_BIND_SERVICE", "SYS_ADMIN"]}),
        ("web", {"security_opt": ["seccomp:unconfined"]}),
        ("web", {"volumes_from": ["runner"]}),
        ("web", {"use_api_socket": True}),
    ],
)
def test_an_unsafe_prod_service_fails(bench: Bench, service: str, change: dict[str, Any]) -> None:
    bench.prod["services"][service] |= change
    result = bench.run()
    assert result.returncode == 1 and f"prod: {service} " in result.stderr


def test_a_named_volume_cannot_hide_a_host_path(bench: Bench) -> None:
    options = {"type": "none", "o": "bind", "device": f"/var/run/{MARKER}"}
    bench.prod["volumes"] = {"caddy_data": {"driver_opts": options}}
    result = bench.run()
    assert result.returncode == 1 and "caddy_data" in result.stderr
    assert MARKER not in result.stdout + result.stderr


@pytest.mark.parametrize("kind", ["secrets", "configs"])
@pytest.mark.parametrize("path", ["/var/run/docker.sock", "/run/docker.sock", "/run/podman.sock"])
def test_a_secret_or_config_cannot_be_a_socket(bench: Bench, kind: str, path: str) -> None:
    bench.prod[kind] = {"hidden": {"file": path}, "plain": {"file": "/x/plain.txt"}}
    result = bench.run()
    assert result.returncode == 1 and "hidden" in result.stderr
    assert "plain" not in result.stderr


def test_a_config_value_is_never_printed(bench: Bench) -> None:
    bench.prod["configs"] = {"inline": {"content": MARKER}}
    bench.prod["services"]["web"]["privileged"] = True
    result = bench.run()
    assert result.returncode == 1
    assert MARKER not in result.stdout + result.stderr


def test_old_compose_exits_2(bench: Bench) -> None:
    bench.flag = "--no-interpolate"
    result = bench.run()
    assert result.returncode == 2
    assert "--no-env-resolution" in result.stderr


def test_a_failing_compose_fails_the_check(bench: Bench) -> None:
    bench.run()
    (bench.bin / "docker").write_text(
        '#!/bin/bash\n[[ "$*" == *--help* ]] && echo --no-env-resolution && exit 0\nexit 15\n'
    )
    env = os.environ | {"PATH": f"{bench.bin}:{os.environ['PATH']}"}
    result = subprocess.run(
        ["bash", str(SCRIPT)], check=False, env=env, capture_output=True, timeout=60
    )
    assert result.returncode not in (0, 2)


def test_the_dev_stack_has_its_constants() -> None:
    api = yaml.safe_load((DEPLOY / "compose.dev.yml").read_text("utf-8"))["services"]["api"]
    environment = api["environment"]
    assert environment["TRUST_PROXY_HOPS"] == "1"
    assert environment["COOKIE_SECURE"] == "false"
    # `-` chứ không phải `:-`: chuỗi rỗng nghĩa là không miễn cho ai (`resolveChatLimitsConfig`).
    assert environment["CHAT_QUOTA_EXEMPT_ROLES"] == "${CHAT_QUOTA_EXEMPT_ROLES-lecture,admin}"


def test_copying_the_dev_template_keeps_the_exempt_roles() -> None:
    # Dòng `CHAT_QUOTA_EXEMPT_ROLES=` trong deploy/.env là đặt rỗng: giảng viên bị tính quota.
    text = (DEPLOY / ".env.example").read_text("utf-8")
    assert not re.search(r"^CHAT_QUOTA_EXEMPT_ROLES=\s*$", text, re.MULTILINE)
    assert "CHAT_QUOTA_EXEMPT_ROLES" in text


def test_the_dev_template_lists_every_backend_name() -> None:
    text = (DEPLOY / ".env.example").read_text("utf-8")
    fixed = {"MONGODB_URI", "AI_SERVICE_URL", "COOKIE_SECURE", "TRUST_PROXY_HOPS"}
    listed = set(re.findall(r"^(?:# )?([A-Z][A-Z0-9_]*)=", text, re.MULTILINE))
    assert sorted(set(backend_names()) - fixed - listed) == []
    assert "STACK_HTTP_PORT" in listed


def test_the_public_services_are_bounded() -> None:
    base = yaml.safe_load((DEPLOY / "compose.base.yml").read_text("utf-8"))["services"]
    assert set(base) == {"caddy", "api", "web"}
    assert all("mem_limit" in service for service in base.values())
    # Caddy là service duy nhất nhận kết nối từ ngoài và chạy bằng root.
    assert base["caddy"]["cap_drop"] == ["ALL"]
    assert base["caddy"]["cap_add"] == ["NET_BIND_SERVICE"]


def test_the_dev_mongo_leaves_room_for_the_others() -> None:
    # Không đặt thì cache của mongod bằng nửa RAM của VM: kernel từng giết nó ngày 2026-12-25.
    mongo = yaml.safe_load((DEPLOY / "compose.dev.yml").read_text("utf-8"))["services"]["mongo"]
    assert mongo["mem_limit"] == "3g"


def test_the_dev_mongo_survives_running_out_of_memory() -> None:
    mongo = yaml.safe_load((DEPLOY / "compose.dev.yml").read_text("utf-8"))["services"]["mongo"]
    # Có lần image thoát mã 0 sau khi mongod bị giết, nên `on-failure` không đủ.
    assert mongo["restart"] == "unless-stopped"
    # `runner` của image gọi `mongod` theo PATH: file này đứng trước /usr/bin và thêm tuỳ chọn.
    assert "./mongo/mongod:/usr/local/sbin/mongod:ro" in mongo["volumes"]
    wrapper = DEPLOY / "mongo" / "mongod"
    assert os.access(wrapper, os.X_OK)
    text = wrapper.read_text("utf-8")
    assert 'exec /usr/bin/mongod "$@"' in text and "close_idle_time=10" in text


def test_the_api_runs_behind_an_init_process() -> None:
    base = yaml.safe_load((DEPLOY / "compose.base.yml").read_text("utf-8"))["services"]
    # Node là PID 1 thì SIGTERM không có tác dụng mặc định: container chờ tới SIGKILL.
    assert base["api"]["init"] is True
