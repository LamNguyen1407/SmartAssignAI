#!/usr/bin/env bash
# Đưa một bản đã qua CI lên máy này (docs/deploy/vm.md):
#   IMAGE_TAG=<commit SHA> ./scripts/deploy.sh   deploy bản đó
#   ./scripts/deploy.sh rollback                 deploy lại bản tốt ngay trước bản đang chạy
# Thoát 0 khi mọi service khoẻ, 1 khi deploy hỏng (in cách sửa), 2 khi chưa đổi gì: thiếu cấu hình hoặc có lượt khác đang chạy.
# Không bao giờ `down`: giữ volume chứng chỉ của Caddy.
set -euo pipefail
cd "$(dirname "$0")/.."

# Container không có healthcheck phải sống liên tục ngần này giây: chết đi sống lại thì lúc nhìn vẫn là `running`.
SETTLE_S=15

refuse() {
  echo "$1" >&2
  exit 2
}

# Hai lượt cùng lúc (CD và lùi bản bằng tay) thì ghi sai bản tốt. Khoá gắn với fd 9 nên mất theo tiến trình này;
# dùng python3 thay cho lệnh flock để script chạy được cả trên macOS.
command -v python3 >/dev/null || refuse "Máy thiếu python3: cài rồi chạy lại"
exec 9> .deploy.lock
locked=0
python3 -c '
import fcntl, sys

try:
    fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(75)
' || locked=$?
case "$locked" in
  0) ;;
  75) refuse "Một lượt deploy khác đang chạy: đợi nó xong rồi chạy lại" ;;
  *) refuse "Không khoá được .deploy.lock (python3 thoát mã $locked)" ;;
esac

# Biến shell thắng .env.prod, như compose.
setting() {
  if [[ -n "${!1:-}" ]]; then
    printf '%s' "${!1}"
  else
    sed -n "s/^$1=//p" .env.prod | tail -n 1 | tr -d "\"'"
  fi
}

if [[ "${1:-}" == rollback ]]; then
  [[ -s .previous-good-tag ]] || refuse "Chưa có .previous-good-tag: không có bản nào để quay lại"
  IMAGE_TAG=$(<.previous-good-tag)
elif [[ $# -gt 0 ]]; then
  refuse "Tham số lạ: $1 (chỉ có: rollback)"
fi
[[ -n "${IMAGE_TAG:-}" ]] || refuse "Thiếu biến IMAGE_TAG"
[[ "$IMAGE_TAG" =~ ^[0-9a-f]{40}$ ]] || refuse "IMAGE_TAG phải là commit SHA đủ 40 ký tự"
export IMAGE_TAG
[[ -f .env.prod ]] || refuse "Thiếu file .env.prod"
wait_s=$(setting DEPLOY_WAIT_S)
wait_s=${wait_s:-120}
[[ "$wait_s" =~ ^[0-9]+$ ]] || refuse "DEPLOY_WAIT_S phải là số giây"

compose=(docker compose --env-file .env.prod -f compose.prod.yml)
runner_images=()
if [[ "$(setting RUNNER_ON_VM)" == 1 ]]; then
  compose+=(--profile runner)
  for name in SANDBOX_IMAGE STATIC_IMAGE; do
    image=$(setting "$name")
    [[ -n "$image" ]] || refuse "RUNNER_ON_VM=1 cần $name trong .env.prod"
    runner_images+=("$image")
  done
fi

# Ghi file tạm rồi đổi tên: đĩa đầy thì tên bản cũ vẫn còn nguyên.
record() {
  echo "$2" > "$1.tmp"
  mv "$1.tmp" "$1"
}

fail() {
  echo "Deploy $IMAGE_TAG hỏng: $1" >&2
  local file
  for file in .last-good-tag .previous-good-tag; do
    if [[ -s "$file" && "$(<"$file")" != "$IMAGE_TAG" ]]; then
      echo "Quay lại bản tốt gần nhất: IMAGE_TAG=$(<"$file") ./scripts/deploy.sh" >&2
      exit 1
    fi
  done
  echo "Chưa có bản tốt nào để quay lại" >&2
  exit 1
}

# In tên các service chưa khoẻ, cách nhau bởi dấu phẩy; không in gì khi mọi service đều khoẻ.
unhealthy() {
  local services
  # Hàm chạy trong `||` nên `set -e` tắt; danh sách rỗng mà bỏ qua thì thành "mọi service đều khoẻ".
  services=$("${compose[@]}" config --services) && [[ -n "$services" ]] || return 1
  "${compose[@]}" ps --all --format json | python3 -c '
import json, re, sys

settle_s, expected = int(sys.argv[1]), sys.argv[2].split()
text = sys.stdin.read().strip()
# Compose cũ in một mảng, bản mới in mỗi container một dòng.
rows = json.loads(text) if text.startswith("[") else [json.loads(x) for x in text.splitlines()]


def good(row):
    if row["State"] != "running":
        return False
    if row["Health"]:
        return row["Health"] == "healthy"
    young = re.match(r"Up (?:Less than a|(\d+)) second", row["Status"])
    return not young or int(young[1] or 0) >= settle_s


bad = []
for name in expected:
    found = [row for row in rows if row["Service"] == name]
    if not found or not all(good(row) for row in found):
        bad.append(name)
print(", ".join(bad))
' "$SETTLE_S" "$services"
}

# Hỏng ở bước kéo thì bản đang chạy chưa bị đụng tới. `runner` không tự kéo image nào của sandbox.
for image in ${runner_images[@]+"${runner_images[@]}"}; do
  docker pull "$image" || { echo "Không kéo được $image; bản đang chạy giữ nguyên" >&2; exit 1; }
done
"${compose[@]}" pull || { echo "Không kéo được image của $IMAGE_TAG; bản đang chạy giữ nguyên" >&2; exit 1; }

"${compose[@]}" up -d --remove-orphans || fail "không khởi động được mọi service (chưa khoẻ: $(unhealthy || true))"

# `up` không tạo lại Caddy khi chỉ Caddyfile đổi. Caddy vừa khởi động có thể chưa nhận lệnh ngay.
for try in 1 2 3 4 5; do
  if "${compose[@]}" exec -T caddy caddy reload --config /etc/caddy/Caddyfile; then
    break
  fi
  if [[ "$try" -eq 5 ]]; then
    echo "Deploy $IMAGE_TAG hỏng: Caddy không nạp được Caddyfile. Lùi image không sửa được lỗi này:" >&2
    echo "chép lại caddy/ và compose.*.yml của commit chạy tốt gần nhất rồi chạy lại deploy.sh" >&2
    exit 1
  fi
  sleep 2
done

deadline=$((SECONDS + wait_s))
while true; do
  bad=$(unhealthy) || bad="không đọc được trạng thái container"
  [[ -n "$bad" ]] || break
  [[ "$SECONDS" -lt "$deadline" ]] || fail "sau ${wait_s} giây vẫn chưa khoẻ: $bad"
  sleep 3
done

last=""
[[ ! -s .last-good-tag ]] || last=$(<.last-good-tag)
if [[ "$last" != "$IMAGE_TAG" ]]; then
  [[ -z "$last" ]] || record .previous-good-tag "$last"
  record .last-good-tag "$IMAGE_TAG"
fi
echo "Đang chạy $IMAGE_TAG, mọi service khoẻ"
