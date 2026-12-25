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
- **Hai secret không nằm trong bản xuất:** `STUDENT_REF_SECRET` và `USER_REF_SECRET`, chỉ có ở `env/api.env` trên VM. Chủ repo cất hai giá trị này trong trình quản lý mật khẩu, không để cạnh file xuất. Mất chúng cùng VM thì dữ liệu khôi phục vẫn mở được, nhưng bài cũ và bài mới của một sinh viên không còn nối với nhau, và lệnh xoá dữ liệu có thể bỏ sót câu hỏi đã chuyển cho giảng viên.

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

> **Khôi phục xong thì trang công khai phải đóng.** Người đã xoá tài khoản hay dữ liệu sau ngày xuất sẽ **sống lại** trong bản khôi phục, và hiện không có cách nào biết họ là ai: hệ thống chỉ ghi số lượng đã xoá, không ghi của ai. Vì vậy bước 8 **chưa làm được**. Chủ repo phải quyết định cách ghi nhớ các lần xoá trước; chưa quyết định thì 443 chỉ mở cho IP của nhóm.

Khôi phục vào một database **tên mới**: `mongorestore` không thay document đã có, nên đổ đè lên database cũ cho ra dữ liệu lẫn lộn. Atlas Free chỉ có 512 MB cho mọi database: cộng dung lượng cũ và mới trước (`vm.md`, bước 12).

Cả phần này dùng user MongoDB **của ứng dụng** (`atlas-migration.md`, mục "User MongoDB"), trừ bước 3 và việc xoá database làm ở Atlas UI bằng tài khoản Atlas của chủ repo. Lệnh `mongorestore` chạy trên laptop, IP của nó phải có trong IP access list.

1. Đóng 443 như `vm.md`, bước 2.
2. **Dừng mọi tiến trình ghi.** Trên VM: `dc --profile runner stop caddy api ai-api ai-worker runner` (hàm `dc` ở `vm.md`, bước 7). Trên laptop: tắt `runner`. Giữ chúng tắt tới bước 7: `ai-worker` hay `runner` chạy trên database đang khôi phục dở sẽ nhận job cũ khi dữ liệu của job chưa về đủ.
3. **Cấp quyền trên `<database mới>`** (Atlas UI, mục Database Access; database chưa có cũng cấp được): user của ứng dụng thêm `readWrite`; role của `runner` thêm ba dòng quyền như bảng ở `atlas-migration.md`. Giữ quyền trên database cũ tới khi kiểm xong. Thiếu bước này thì bước 4 báo `not authorized` và không khôi phục gì.
4. Khôi phục, từ gốc repo. Nhập URI của user ứng dụng, **không kèm tên database**, vào file cấu hình tạm: tham số `--uri` để lộ mật khẩu trong danh sách tiến trình.

   ```bash
   read -rs RESTORE_URI
   (umask 077 && printf "uri: '%s'\n" "$(printf '%s' "$RESTORE_URI" | sed "s/'/''/g")" > deploy/backups/restore.yml); unset RESTORE_URI
   mongorestore --config deploy/backups/restore.yml --archive=deploy/backups/<tên file> --gzip \
     --nsInclude '<database cũ>.*' --nsFrom '<database cũ>.*' --nsTo '<database mới>.*'
   rm deploy/backups/restore.yml
   ```

   Mong đợi, đủ cả ba: lệnh không báo `Failed:`, dòng cuối có `0 document(s) failed to restore`, số document lớn hơn 0. Mã thoát không đủ để tin: có document lỗi nó vẫn là 0. Số document bằng 0 là sai tên database cũ. **Đứt giữa chừng thì xoá `<database mới>` ở Atlas UI rồi mới chạy lại:** document đã về từ lần trước bị tính là lỗi, không phân biệt được với lỗi thật.
5. Tạo search index cho database mới (`mongodump` có giữ search index hay không: chưa kiểm chứng). Atlas Free cho tối đa ba index trên cả cluster, nên xoá hai index của database cũ ở Atlas UI trước, rồi chạy `atlas-migration.md`, bước 2 với `MONGODB_DB=<database mới>` và user của ứng dụng → mã 0.
6. **Chuyển sang database mới:** đổi tên database trong `MONGODB_URI` của `env/api.env`, `MONGODB_DB` của `env/ai.env`, `MONGODB_DB` của `runner` (`ai/runner/.env` trên laptop hoặc `env/runner.env`). VM mới thì điền lại `STUDENT_REF_SECRET` và `USER_REF_SECRET` cũ.
7. Trên VM: `cd ~/smartassign && IMAGE_TAG=$(cat .last-good-tag) ./scripts/deploy.sh` → mã 0. VM mới chưa có `.last-good-tag`: thay `$(cat .last-good-tag)` bằng SHA đủ 40 ký tự của commit CI đã xanh (`vm.md`, bước 7). Bật lại `runner`. Nhúng lại đề cũ nếu có: `atlas-migration.md`, bước 5. Đăng nhập thử, mở một bài cũ, nộp một bài tự kiểm tra và thấy nó có kết quả.
8. **Làm lại các lần xoá dữ liệu: chưa làm được**, xem khung ở trên. Không mở 443 cho mọi người.

Đã diễn tập ngày 2026-12-25 từ bước 2 (bằng `docker stop`) tới bước 7 và việc xoá database cũ, với dữ liệu bịa trên MongoDB 8.0 có xác thực và hai user ở trên. Chưa thử: Atlas UI, search index (bước 5), `deploy.sh` và trang thật trên VM.

Kiểm xong bản mới thì gỡ quyền trên database cũ và xoá nó ở Atlas UI.
