# ADR 004 — Hàng đợi job bằng collection MongoDB; `runner` tách riêng

Ngày: 2026-12-10 · Trạng thái: chấp nhận (chủ repo duyệt 2026-12-13)

## Bối cảnh

Nạp tài liệu và đánh giá bài nộp là việc chạy nền, mất từ vài giây tới vài phút. Chạy C++ của sinh viên cần Docker, mà host miễn phí không cho. Thêm Redis là thêm một thành phần phải dựng, và gói Redis miễn phí tính theo số lệnh nên polling tốn quota.

## Lựa chọn

- Một collection `Job` với `type`, `stage`, `status`, `attempts`, `lockedUntil`, `leaseToken`, `availableAt`, `idempotencyKey`, `payload`, `result`, `error`. `availableAt` lùi lịch khi thử lại; `leaseToken` là mã của một lần nhận job: heartbeat, complete và fail chỉ ghi khi worker còn giữ đúng token đó.
- Worker nhận job bằng một lệnh cập nhật nguyên tử (tìm job đang chờ hoặc đã hết hạn giữ, đặt hạn giữ mới). Hết hạn giữ mà chưa xong thì job được nhận lại; quá số lần thử thì chuyển `failed` kèm lỗi.
- Mỗi bước của job phải chạy lại được mà không sinh dữ liệu trùng.
- `ai-worker` nhận các bước không chạy code (nạp tài liệu, LLM đọc code, tổng hợp). `runner` nhận các bước biên dịch, chạy test, phân tích tĩnh.
- `runner` chỉ cần kết nối đi ra tới MongoDB, nên đặt được trên laptop hoặc một VM khác với phần còn lại.

## Hệ quả

- Không thêm Redis.
- Phải tự viết và tự test phần nhận job, hạn giữ, thử lại (ước chừng một module nhỏ).
- Độ trễ nhận job bằng chu kỳ polling; chấp nhận được với quy mô đồ án.
- Nếu sau này cần thông lượng cao thì đổi sang hàng đợi chuyên dụng; hợp đồng `POST → 202 {jobId}`, route kéo kết quả `POST /v1/jobs/query` (cùng `GET /v1/jobs/{id}`) không đổi.
