#!/usr/bin/env bash
# Xuất toàn bộ dữ liệu ra deploy/backups/ (docs/deploy/backup.md). Cần `mongodump` của MongoDB Database Tools.
# MONGODB_EXPORT_URI: URI có mật khẩu, đưa qua biến môi trường. Không tham số nào, không dòng output nào chứa nó.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

uri=${MONGODB_EXPORT_URI:-}
unset MONGODB_EXPORT_URI
if [[ -z "$uri" ]]; then
  echo "Thiếu biến MONGODB_EXPORT_URI" >&2
  exit 2
fi

mkdir -p backups
chmod 700 backups
cfg=$(mktemp)
archive="backups/$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
# Ghi vào tên tạm rồi mới đổi tên: xuất hỏng giữa chừng không để lại file trông như bản đủ.
partial="$archive.partial"
trap 'rm -f "$cfg" "$partial"' EXIT
chmod 600 "$cfg"
# Mật khẩu qua file cấu hình: tham số dòng lệnh ai trên máy cũng xem được bằng `ps`. Nháy đơn trong YAML viết đôi.
printf "uri: '%s'\n" "$(sed "s/'/''/g" <<<"$uri")" > "$cfg"

mongodump --config "$cfg" --archive="$partial" --gzip
chmod 600 "$partial"
mv "$partial" "$archive"
echo "Đã xuất $PWD/$archive ($(du -h "$archive" | cut -f1 | tr -d ' '))"
