# Xuất và khôi phục dữ liệu

Atlas Free không có backup. Chạy một lần trước buổi bảo vệ (spec mục 14) và trước mọi thay đổi trên cluster (`atlas-migration.md`).

**File xuất chứa toàn bộ dữ liệu sinh viên**: tài khoản, bài nộp, hội thoại.

- Chỉ để trên ổ đã mã hoá (macOS: `fdesetup status` → `FileVault is On.`). Phải chép đi nơi khác thì mã hoá file trước.
- Giữ tối đa một bản. Xoá sau buổi bảo vệ.
- Không commit: git bỏ qua `backups/`.

## Xuất

1. Cài MongoDB Database Tools, một lần: `brew tap mongodb/brew && brew install mongodb-database-tools` → `mongodump --version` in phiên bản.

2. Nhập URI vào biến môi trường, không gõ vào dòng lệnh (lịch sử của shell sẽ giữ nó), rồi xuất:

   ```bash
   read -rs MONGODB_EXPORT_URI && export MONGODB_EXPORT_URI
   ./deploy/scripts/export-db.sh
   unset MONGODB_EXPORT_URI
   ```

   Mong đợi: mã 0 và dòng `Đã xuất …/deploy/backups/<giờ UTC>.archive.gz (<kích thước>)`.

- URI có tên database trong đường dẫn thì chỉ xuất database đó.
- Hỏng giữa chừng: mã khác 0, không để lại file mới, bản cũ còn nguyên. File `.archive.gz.partial` chỉ còn sót khi máy tắt đột ngột: xoá nó, đó không phải bản đủ.
- Thư mục có quyền `700`, file có quyền `600`.

## Thử khôi phục

Một bản xuất chưa từng khôi phục thử thì chưa chắc dùng được. **Chỉ thử với bản xuất từ `mongo` dev**, vào một database tạm:

```bash
export MONGODB_EXPORT_URI='mongodb://127.0.0.1:27017/smartassign_demo?directConnection=true'
./deploy/scripts/export-db.sh
unset MONGODB_EXPORT_URI
mongorestore --archive=deploy/backups/<tên file> --gzip \
  --nsFrom 'smartassign_demo.*' --nsTo 'smartassign_restore_check.*' \
  --uri 'mongodb://127.0.0.1:27017/?directConnection=true'
```

Mong đợi: `… document(s) restored successfully. 0 document(s) failed to restore.` với số document lớn hơn 0. Xong thì xoá database tạm và bản xuất thử:

```bash
docker compose -f deploy/compose.dev.yml exec -T mongo mongosh --quiet \
  'mongodb://localhost:27017/smartassign_restore_check?directConnection=true' --eval 'db.dropDatabase()'
rm deploy/backups/<tên file>
```

## Khôi phục thật

Chủ repo làm, vào một database trống. Ghi URI vào file cấu hình tạm quyền `600` (một dòng `uri: '<URI>'`) rồi dùng `mongorestore --config <file>`: tham số `--uri` để lộ mật khẩu trong danh sách tiến trình.

1. `mongorestore --config <file> --archive=<bản xuất> --gzip` → `0 document(s) failed to restore`. Xoá file cấu hình.
2. Tạo lại search index (`mongodump` có giữ search index hay không: chưa kiểm chứng): `python -m app.search_indexes --wait 120` → mã 0.
3. `python -m app.reembed --dry-run` → mã 0, dòng cuối có `documents=` đúng số đề đã nạp và `stale=0`. `model=` phải trùng `EMBEDDING_MODEL` của `ai-api` (không đặt: `gemini-embedding-2`); khác thì sửa biến rồi đếm lại, chưa chạy thật. `stale` khác 0 thì chạy lại không có `--dry-run` tới khi dòng cuối có `remaining=0 failed=0`. `Không có đề nào đã nạp…` và mã 1: trỏ nhầm database, hoặc bản xuất không có đề nào.
4. **Làm lại các lần xoá dữ liệu.** Người đã xoá tài khoản hay dữ liệu sau ngày xuất thì **sống lại** trong bản khôi phục. Chủ repo giữ danh sách mã giả danh của những lần xoá đó và xoá lại từng người trước khi mở trang.
