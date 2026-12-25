#!/usr/bin/env bash
# Kiểm tĩnh các file compose: cổng, profile, tên biến. Không chạm container, không đọc file .env nào.
# Thoát 0 khi đạt, 1 khi có lỗi, 2 khi máy thiếu công cụ. Lỗi chỉ nêu tên service và tên khoá.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v jq >/dev/null; then
  echo "Thiếu jq" >&2
  exit 2
fi
help=$(docker compose config --help 2>&1 || true)
if [[ "$help" != *--no-env-resolution* ]]; then
  echo "Compose quá cũ: cần cờ --no-env-resolution" >&2
  exit 2
fi

# `config` in giá trị đã nội suy: chạy với môi trường rỗng, rồi bỏ mọi giá trị của `environment` trước khi đọc.
render() {
  local file=$1
  shift
  env -i PATH="$PATH" HOME="$HOME" IMAGE_REGISTRY=ghcr.io/example IMAGE_TAG=check \
    SITE_ADDRESS=check.invalid ACME_EMAIL=check@invalid.example \
    docker compose --env-file /dev/null -f "$file" "$@" config --format json --no-env-resolution |
    jq '{
      name,
      services: (.services | map_values(if .environment then .environment |= keys else . end)),
      volumes_with_options: [.volumes // {} | to_entries[] | select(.value.driver_opts) | .key],
      socket_files: [(.secrets, .configs) // {} | to_entries[] | select(.value.file // "" | endswith(".sock")) | .key]
    }'
}

# Các file env của prod chỉ có trên VM, mà có bản Compose vẫn đòi chúng tồn tại dù đã có --no-env-resolution:
# bỏ `env_file` của prod khi kiểm, vì script không đọc file env nào.
no_env_files=$(mktemp)
trap 'rm -f "$no_env_files"' EXIT
cat > "$no_env_files" <<'YAML'
services:
  api: {env_file: !reset []}
  ai-api: {env_file: !reset []}
  ai-worker: {env_file: !reset []}
  runner: {env_file: !reset []}
YAML

dev=$(render compose.dev.yml --profile stack --profile runner)
prod=$(render compose.prod.yml -f "$no_env_files" --profile runner)

DEV="$dev" PROD="$prod" python3 - <<'PY'
import json
import os
import re
import sys
from pathlib import Path

errors = []


def check(ok, message):
    if not ok:
        errors.append(message)


dev = json.loads(os.environ["DEV"])
services = dev["services"]
check(dev["name"] == "smartassign-dev", "dev: tên project phải là smartassign-dev")
for name, service in services.items():
    for port in service.get("ports", []):
        check(
            port.get("host_ip") == "127.0.0.1",
            f"dev: {name} mở cổng {port['target']} ra ngoài 127.0.0.1",
        )
for name in ("caddy", "api", "web"):
    check(name in services, f"dev: thiếu service {name}")
    check("stack" in services.get(name, {}).get("profiles", []), f"dev: {name} thiếu profile stack")
check(len(services.get("caddy", {}).get("ports", [])) == 1, "dev: caddy phải có đúng một cổng")
api = services.get("api", {})
check(not api.get("env_file"), "dev: api không được có env_file")
example = Path("../backend/.env.example").read_text("utf-8")
names = set(re.findall(r"^([A-Z][A-Z0-9_]*)=", example, re.MULTILINE)) - {"PORT", "NODE_ENV"}
for name in sorted(names - set(api.get("environment", []))):
    errors.append(f"dev: api thiếu biến {name}")

# Giới hạn và lớp khoá mà prod phải giữ y như dev.
SAME = (
    "command user read_only tmpfs cap_drop security_opt mem_limit stop_grace_period healthcheck"
).split()
dev_services = services
prod = json.loads(os.environ["PROD"])
services = prod["services"]
check(prod["name"] == "smartassign", "prod: tên project phải là smartassign")
# Thư mục hay socket của máy chủ chỉ vào container ở hai chỗ này: socket Docker tương đương quyền root.
BINDS = {"caddy": {str(Path("caddy").resolve())}, "runner": {"/var/run/docker.sock"}}
CAPABILITIES = {"caddy": {"NET_BIND_SERVICE"}}
for name in prod["volumes_with_options"]:
    errors.append(f"prod: volume {name} không được có driver_opts: nó nối được đường dẫn của máy chủ")
for name in prod["socket_files"]:
    errors.append(f"prod: secret hay config {name} trỏ vào một socket của máy chủ")
for name, service in services.items():
    for key in ("privileged", "network_mode", "pid", "ipc", "devices", "volumes_from", "use_api_socket"):
        check(not service.get(key), f"prod: {name} không được đặt {key}")
    extra = set(service.get("cap_add") or []) - CAPABILITIES.get(name, set())
    check(not extra, f"prod: {name} có cap_add ngoài danh sách cho phép")
    loosened = set(service.get("security_opt") or []) - {"no-new-privileges:true"}
    check(not loosened, f"prod: {name} có security_opt ngoài no-new-privileges:true")
    for volume in service.get("volumes", []):
        if volume["type"] == "bind":
            allowed = volume["source"] in BINDS.get(name, set())
            check(allowed, f"prod: {name} nối một đường dẫn của máy chủ vào {volume['target']}")
    check(name == "caddy" or not service.get("ports"), f"prod: {name} không được mở cổng")
    check("build" not in service, f"prod: {name} không được build trên VM")
    tag = service.get("image", "").rpartition("/")[2].partition(":")[2]
    check(tag not in ("", "latest"), f"prod: {name} phải có tag image khác latest")
targets = [volume["target"] for volume in services["caddy"].get("volumes", [])]
check("/data" in targets, "prod: caddy thiếu volume /data, nơi giữ chứng chỉ")
check("runner" in services["runner"].get("profiles", []), "prod: runner phải có profile runner")
for name in ("ai-api", "ai-worker", "runner"):
    for key in SAME:
        same = services[name].get(key) == dev_services[name].get(key)
        check(same, f"prod: {name} có {key} khác bản dev")

if errors:
    print("\n".join(errors), file=sys.stderr)
    sys.exit(1)
print("compose: đạt")
PY
