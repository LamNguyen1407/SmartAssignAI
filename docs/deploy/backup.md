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

Chủ repo làm.

> **Khôi phục xong thì trang công khai phải đóng.** Người đã xoá tài khoản hay dữ liệu sau ngày xuất sẽ **sống lại** trong bản khôi phục, và hiện không có cách nào biết họ là ai: hệ thống chỉ ghi số lượng đã xoá, không ghi của ai. Vì vậy bước 7 **chưa làm được**. Chủ repo phải quyết định cách ghi nhớ các lần xoá trước; chưa quyết định thì 443 chỉ mở cho IP của nhóm.

Khôi phục vào một database **tên mới**: `mongorestore` không thay document đã có, nên đổ đè lên database cũ cho ra dữ liệu lẫn lộn. Atlas Free chỉ có 512 MB cho mọi database: cộng dung lượng cũ và mới trước (`vm.md`, bước 12).

1. Đóng 443 như `vm.md`, bước 2.
2. **Dừng mọi tiến trình ghi.** Trên VM: `dc --profile runner stop caddy api ai-api ai-worker runner` (hàm `dc` ở `vm.md`, bước 7). Trên laptop: tắt `runner`. Giữ chúng tắt tới bước 6: `ai-worker` hay `runner` chạy trên database đang khôi phục dở sẽ nhận job cũ khi dữ liệu của job chưa về đủ.
3. Ghi URI (không kèm tên database) vào file cấu hình tạm quyền `600`, một dòng `uri: '<URI>'`: tham số `--uri` để lộ mật khẩu trong danh sách tiến trình.

   ```bash
   mongorestore --config <file> --archive=<bản xuất> --gzip \
     --nsInclude '<database cũ>.*' --nsFrom '<database cũ>.*' --nsTo '<database mới>.*'
   ```

   Mong đợi: `0 document(s) failed to restore`, số document lớn hơn 0. Xoá file cấu hình.
4. Tạo search index cho database mới (`mongodump` có giữ search index hay không: chưa kiểm chứng). Atlas Free cho tối đa ba index trên cả cluster, nên xoá hai index của database cũ ở Atlas UI trước, rồi chạy `atlas-migration.md`, bước 2 với `MONGODB_DB=<database mới>` → mã 0.
5. **Chuyển sang database mới:** cấp quyền trên nó cho hai user MongoDB (`atlas-migration.md`), rồi đổi tên database trong `MONGODB_URI` của `env/api.env`, `MONGODB_DB` của `env/ai.env`, `MONGODB_DB` của `runner` (`ai/runner/.env` trên laptop hoặc `env/runner.env`).
6. Chạy lại `deploy.sh` với `IMAGE_TAG` đang dùng → mã 0. Bật lại `runner`. Nhúng lại đề cũ nếu có: `atlas-migration.md`, bước 5. Đăng nhập thử, mở một bài cũ.
7. **Làm lại các lần xoá dữ liệu: chưa làm được**, xem khung ở trên. Không mở 443 cho mọi người.

Giữ database cũ tới khi kiểm xong bản mới, rồi xoá nó.
