# Chuyển cluster Atlas sang index của v2

Việc của **chủ repo**, làm một lần, sau khi đã có số đo A0 (spec mục 6.3; `docs/eval/runbook-a0.md`).

> **Không quay lại được bản v1 trên cluster này.** Atlas Free cho tối đa ba search index và v1 đang dùng đủ ba (`vector_index`, `full_text_search`, `vector_cache`). Xoá chúng để lấy chỗ cho v2 thì v1 không tìm được gì trên cluster đó nữa. A0 vẫn chạy lại được trên MongoDB cục bộ.

## Các bước

0. **Xuất dữ liệu trước**, theo `backup.md`. Chưa có file `.archive.gz` thì dừng ở đây.

1. Atlas UI, trang search index của cluster: xoá `vector_index`, `full_text_search`, `vector_cache`. Mong đợi: còn 0 index.

2. Tạo index của v2 từ laptop (IP của laptop phải có trong IP access list):

   ```bash
   cd ai
   read -rs MONGODB_URI && export MONGODB_URI
   MONGODB_DB=<tên database> .venv/bin/python -m app.search_indexes --wait 120
   unset MONGODB_URI
   ```

   Mong đợi: mã 0, hai dòng `kb_chunk_vector` và `kb_chunk_text` đều `queryable` và `matches` là `True`. Mã 1 là chưa xong: chạy lại, lệnh không tạo trùng.

3. Deploy `ai-api` (`vm.md`). Nó chỉ tạo index còn thiếu, không xoá index nào.

4. Atlas UI: tổng số search index của cluster ≤ 3, trong đó có hai index trên.

5. **Nhúng lại đề nạp trước M6.** Đề dài (chế độ `retrieval`) nạp trước M6 bị từ chối trả lời cho tới khi lệnh dưới chạy xong; đề ngắn không bị ảnh hưởng. Lệnh gọi API nhúng **thật** và tính vào hạn mức. Chạy trên VM, vì nó cần đủ biến của `ai` (hàm `dc` ở `vm.md`, bước 7):

   ```bash
   dc exec -T ai-api python -m app.reembed --dry-run   # đếm chunk cũ, không gọi API
   dc exec -T ai-api python -m app.reembed
   dc exec -T ai-api python -m app.reembed --dry-run   # phải có stale=0
   ```

   Mong đợi ở lệnh đếm: mã 0, dòng cuối có `documents=` đúng số đề đã nạp. `model=` phải trùng `EMBEDDING_MODEL` của `ai-api` (không đặt: `gemini-embedding-2`); khác thì sửa biến rồi đếm lại, chưa chạy thật. Chạy thật tới khi dòng cuối có `remaining=0 failed=0`; đếm lại phải ra `stale=0`. `Không có đề nào đã nạp…` và mã 1: sai `MONGODB_URI` hoặc `MONGODB_DB`, hoặc database chưa có đề nào. Mã 1 kèm tên đề là còn đề lỗi (thường do hạn mức): chạy lại, phần đã nhúng được giữ. Mã 2 là thiếu biến.

## User MongoDB

Hai user, hai mật khẩu:

| User | Quyền | Nằm ở |
| --- | --- | --- |
| của ứng dụng | `readWrite` trên đúng một database | `env/api.env`, `env/ai.env` trên VM |
| của `runner` | role riêng, bảng dưới | `ai/runner/.env` trên laptop, hoặc `env/runner.env` khi `RUNNER_ON_VM=1` |

Role riêng của `runner` (Atlas UI, mục Database Access, Custom Roles) gồm đúng những gì code đọc và ghi (`JobQueue` ở `ai/jobs/queue.py`, `GridFsFileSource` ở `ai/jobs/ingestion.py`):

| Collection | Quyền |
| --- | --- |
| `jobs` | `find`, `update` |
| `documents.files` | `find` |
| `documents.chunks` | `find` |

Đã thử ngày 2026-12-25 trên MongoDB 8.0 có xác thực: nhận, gia hạn, trả, đánh hỏng job và đọc file đều được; đọc `users`, thêm hay xoá job đều bị từ chối. Giao diện role của Atlas thì chưa thử (chưa kiểm chứng), nên kiểm trước khi dùng thật: `python -m runner health` → mã 0, rồi nộp một bài tự kiểm tra và thấy nó có kết quả. User này không đọc được `users`: `runner` là tiến trình duy nhất chạy code lạ và cầm socket Docker.

## Mạng và cluster

- IP access list: chỉ IP của VM, và IP của laptop khi `runner` chạy ở đó. Không dùng `0.0.0.0/0`.
- Cluster Free không có kết nối nào trong 30 ngày thì Atlas có thể tạm dừng nó: mở trang ít nhất 30 ngày một lần.
- Dung lượng 512 MB: cách theo dõi ở `vm.md`, bước 12.
