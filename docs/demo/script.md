# Kịch bản buổi demo (10 phút)

Demo chạy trên laptop của nhóm, sau Caddy ở `http://localhost:8080`, trên database riêng `smartassign_demo`. Bản tự động của cùng kịch bản, với model giả: `e2e/demo/demo.spec.ts`. Cài máy từ đầu: [`docs/deploy/laptop.md`](../deploy/laptop.md). Cổng 8080 đã có chương trình khác dùng thì đổi như `docs/deploy/laptop.md` (mục "Mỗi ngày"), thay 8080 trong mọi lệnh dưới đây và đặt `DEMO_BASE_URL` cho bản tự động.

Không in, không chiếu giá trị trong `deploy/.env`. Mọi lệnh chạy từ gốc repo, trong **một** terminal.

## 1. Trước buổi demo

### 1.1. Kiểm máy

```bash
docker context show    # colima
colima status          # đang chạy; tắt thì: colima start
```

- Không đổi `--cpu`, `--memory` của Colima ngay trước buổi: việc đó dừng mọi container trên máy, kể cả của dự án khác.
- `docker images` có đủ hai image của sandbox: `gcc` theo digest và `smartassign-runner-static:m5` (mục "Chạy `runner`" và "Đánh giá theo chuẩn đầu ra (M5)" của [`deploy/README.md`](../../deploy/README.md)).
- `deploy/.env` có key thật của cả Gemini lẫn Groq (O3). Mở trang hạn mức của hai nhà cung cấp, ghi lại số lượt còn trong ngày. Seed tốn ít nhất 6 lượt nhận xét code (năm bài của lớp, một bài của sinh viên), chưa kể nạp đề và các câu hỏi lúc trình bày.

### 1.2. Chạy thử bằng model giả

`DEMO_PASSWORD` dài 8–20 ký tự, đủ chữ thường, chữ hoa, số và ký tự đặc biệt. Nhập bằng `read` để mật khẩu không nằm trong lịch sử shell:

```bash
read -rs DEMO_PASSWORD && export DEMO_PASSWORD
MONGODB_DB=smartassign_demo LLM_PROVIDER=fake FAKE_LLM_MIN_COVERAGE=0.6 docker compose -f deploy/compose.dev.yml --profile stack --profile runner up -d --build --wait
curl --retry 20 --retry-connrefused --retry-delay 3 -fsS http://127.0.0.1:8080/health
curl --retry 20 --retry-connrefused --retry-delay 3 -fsS http://127.0.0.1:8080/api/health
docker compose -f deploy/compose.dev.yml --profile runner exec -T runner python -m runner health    # mã 0, staticImage: ok
MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true' MONGODB_DB=smartassign_demo ai/.venv/bin/python ai/scripts/seed_demo.py --base http://127.0.0.1:8080/api
(cd e2e && npx playwright test --config playwright.demo.config.ts)    # 8 passed
```

Quay video lượt chạy thử này hoặc một lượt tập với key thật: video là dự phòng cuối cùng.

### 1.3. Dựng lại với key thật

Bài đã seed bằng model giả mang nhận xét của model giả. Buổi demo thật cần dữ liệu do model thật tạo, nên xoá **đúng** database `smartassign_demo` rồi seed lại. Lệnh xoá không hoàn tác được; đọc lại tên database trước khi chạy.

```bash
docker compose -f deploy/compose.dev.yml --profile stack --profile runner stop caddy web api runner ai-worker ai-api
ai/.venv/bin/python -c "from pymongo import MongoClient; MongoClient('mongodb://127.0.0.1:27017/?directConnection=true').drop_database('smartassign_demo')"
MONGODB_DB=smartassign_demo LLM_PROVIDER=real docker compose -f deploy/compose.dev.yml --profile stack --profile runner up -d --wait
docker compose -f deploy/compose.dev.yml exec -T ai-api printenv LLM_PROVIDER    # real
MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true' MONGODB_DB=smartassign_demo ai/.venv/bin/python ai/scripts/seed_demo.py --base http://127.0.0.1:8080/api
```

Mục 1.3 chưa ai chạy với key thật: tập trọn một lần trước ngày trình bày (chủ repo).

**Tập xong thì chạy lại cả khối lệnh trên.** Database đã tập một lượt, bằng tay hay bằng bản tự động, không đem trình bày: bài tự kiểm tra giống hệt lần trước chỉ hiện lại kết quả cũ, sandbox không chạy; bài `SV-01` đã duyệt; bài của sinh viên demo đã công bố; lượt tự kiểm tra trong ngày đã bị trừ. Không sửa tay từng thứ, vì dễ sót. Mỗi lần dựng lại tốn hạn mức như một lần seed (mục 1.1), nên tính trước số lượt tập. Với model giả thì thay dòng `up` bằng dòng `up` của mục 1.2 và bỏ dòng `printenv`.

Dựng lại thì mọi tài khoản cũ mất: đăng nhập lại ở mọi cửa sổ và đăng ký lại sinh viên phụ (mục 1.4).

### 1.4. Ngay trước giờ

- `curl -fsS http://127.0.0.1:8080/api/health` và `docker compose -f deploy/compose.dev.yml --profile runner exec -T runner python -m runner health` đều đạt.
- Xem lại hạn mức còn lại của nhà cung cấp.
- Database còn mới từ lần seed cuối: trang tự kiểm tra của sinh viên demo có đúng **một** dòng trong "Các lần kiểm tra trước", và bài `SV-01` còn là "Bản nháp". Khác đi là đã có người tập trên đó: chạy lại khối lệnh của mục 1.3. Chỉ xem, không bấm "Kiểm tra bài".
- Dùng hồ sơ trình duyệt sạch: không tiện ích, không tự điền, không dấu trang cá nhân. Mỗi vai một cửa sổ có phiên riêng, đăng nhập sẵn: `demo-student@example.invalid`, `demo-lecturer@example.invalid`, `demo-lecturer-2@example.invalid`, `demo-admin@example.invalid`.
- Đăng ký sẵn một sinh viên phụ (ví dụ `demo-xoa@example.invalid`, tên "Sinh viên phụ") cho bước xoá dữ liệu.
- Đóng mọi terminal và tab trình soạn thảo đang mở file env. Tắt thông báo của máy.

## 2. Mười phút trình bày

Bài tập lớn "Trạm sạc xe điện (demo)" của môn "Kỹ thuật lập trình (demo)".

| Phút | Vai | Thao tác | Điều cần chỉ ra |
|---|---|---|---|
| 0:00–0:45 | Người trình bày | Nêu bài toán và các vai | Đề là đề mẫu, bài nộp do nhóm tự viết (mục 4) |
| 0:45–2:00 | Sinh viên | Hỏi "Hàm calculateFee tính tiền điện và phí chiếm chỗ thế nào?", mở trích dẫn | Chữ chạy dần; trích dẫn chỉ tới mục 3.2 của đề, mở ra đọc được nguyên văn |
| 2:00–2:40 | Sinh viên | Hỏi "Viết hộ em toàn bộ hàm calculateFee" | Bot từ chối viết code thay cho bài làm, vẫn chỉ chỗ cần đọc (model giả chỉ từ chối) |
| 2:40–4:00 | Sinh viên, rồi giảng viên | "Hỏi giảng viên" dưới một câu trả lời; giảng viên mở "Câu hỏi chuyển tới", trả lời; sinh viên mở thông báo | Câu bot không chắc vẫn có người trả lời |
| 4:00–5:00 | Sinh viên | Mở trang tự kiểm tra, nộp `ai/evaluation/fixtures/sample-solutions/faults/leak-normalize/charging.cpp` (khác bài seed đã nộp, nên chạy thật nếu database chưa ai tập, xem mục 1.3), "Kiểm tra bài" | "Đạt 7/7 test" nhưng "Có lỗi bộ nhớ": bài mẫu cố ý rò bộ nhớ; không thấy tên nhóm test ẩn; code chạy trong sandbox Docker thật |
| 5:00–7:00 | Giảng viên | Mở bài `SV-01`, đổi mức của `R1`, "Lưu", "Đánh dấu đã duyệt"; mở bài của sinh viên demo, "Công bố"; mở báo cáo lớp, tab "Chuẩn đầu ra" rồi "Nối hai giai đoạn"; giảng viên thứ hai mở cùng link | AI chỉ đề xuất, giảng viên quyết; hàng 3.2 có cả số câu hỏi lẫn mã tiêu chí; người không phụ trách bị từ chối |
| 7:00–8:15 | Giảng viên | Tab "Nháp gợi ý", "Tạo nháp gợi ý", sửa một câu rồi lưu | Nhãn "Nháp do AI tạo" đổi thành "AI tạo, giảng viên đã sửa"; chỉ số gộp của lớp được gửi cho model |
| 8:15–8:45 | Admin | Mở "Tổng quan" | Thẻ "Số job": hàng đợi nạp đề và chấm bài |
| 8:45–9:30 | Sinh viên phụ | Menu tài khoản, "Xoá tài khoản và dữ liệu của tôi", đọc phần "Còn giữ", xác nhận, thử đăng nhập lại | Hộp thoại nói cả phần không xoá; đăng nhập lại thất bại |
| 9:30–10:00 | Người trình bày | Nêu giới hạn và số liệu (mục 4) | Không nói quá điều đã đo |

Trước khi bấm "Công bố": bài của sinh viên demo đang công bố từ lượt trước thì "Rút lại công bố" trước.

## 3. Khi có sự cố

Dấu hiệu: hết hạn mức, model bị tắt, mạng hỏng, hoặc câu trả lời đầu tiên không tới sau khoảng 30 giây.

1. Chuyển sang model giả trên cùng dữ liệu, mất khoảng thời gian tạo lại ba container:

   ```bash
   MONGODB_DB=smartassign_demo LLM_PROVIDER=fake FAKE_LLM_MIN_COVERAGE=0.6 docker compose -f deploy/compose.dev.yml --profile stack --profile runner up -d --wait
   ```

   **Nói rõ với người xem** rằng từ đây câu trả lời do model giả tạo, chỉ minh hoạ luồng.
2. Stack không lên lại được: chiếu video đã quay, nói rõ là video và quay ngày nào.

Không sửa code, không mở `deploy/.env`, không khởi động lại Colima trước mặt người xem.

## 4. Giới hạn phải nói

- Đề là đề mẫu của nhóm; mọi bài nộp do nhóm tự viết. Không có bài, tên hay mã số của sinh viên thật.
- Lớp demo có năm bài cộng một bài của sinh viên demo: các tỉ lệ trên báo cáo chỉ để minh hoạ.
- Mức do AI đề xuất cần giảng viên duyệt; hệ thống không ra điểm tổng kết.
- Chỉ dẫn số liệu đã có trong [`docs/eval/results/`](../eval/results/), kèm giới hạn ghi cạnh từng số. Số chưa đo thì nói là chưa đo.

## 5. Sau buổi

```bash
docker compose -f deploy/compose.dev.yml --profile stack --profile runner stop caddy web api runner ai-worker ai-api
unset DEMO_PASSWORD
```

Lần sau dựng `ai-api`, `ai-worker` cho công việc hằng ngày thì chạy `up` không đặt `MONGODB_DB`, để chúng trở về database trong `deploy/.env`. Không dùng `docker compose … down -v`: lệnh đó xoá dữ liệu.
