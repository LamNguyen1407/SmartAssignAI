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
    docker compose --env-file /dev/null -f "$file" "$@" config --format json --no-env-resolution |
    jq '{name, services: (.services | map_values(if .environment then .environment |= keys else . end))}'
}

dev=$(render compose.dev.yml --profile stack --profile runner)

DEV="$dev" python3 - <<'PY'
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

if errors:
    print("\n".join(errors), file=sys.stderr)
    sys.exit(1)
print("compose: đạt")
PY
