# Test công khai của đề mẫu `sample-ktlt-01`

Nguồn là [`../sample-spec/spec.md`](../sample-spec/spec.md) phiên bản 1.1. Mọi `expected` tính tay từ đề, không chép từ output của lời giải. Định dạng thư mục theo hợp đồng C6 ([hợp đồng M4](../../../../docs/superpowers/plans/2026-12-11-m4-contracts.md)); so output ở chế độ `trim`. Đóng gói: `python -m evaluation.fixture_zips --out DIR` (chạy trong `ai/`).

| File | Kiểm gì | Mục đề |
|---|---|---|
| `public-io/cases/sample/` (`args`, `input.txt`, `expected`) | Ví dụ của đề; `input.txt` và `expected` trùng `sessions.txt` và `expected_output.txt` của bộ khởi đầu | 3.3, 3.4, 4.3 |
| `public-io/cases/usage/` (`exit_code`, `expected`) | Thiếu tham số: mã 1 | 4.3 |
| `public-io/cases/missing-file/` (`args`, `exit_code`, `expected`) | Không mở được tệp: mã 2 | 3.3, 4.3 |
| `public-io/cases/edge-lines/` (`args`, `input.txt`, `expected`) | Dòng trống, `\r\n`, `24:00`, `17:00`, `20:59`, phiên đúng 60 phút, lượng điện 0, dòng sai định dạng, dòng cuối không có ký tự xuống dòng, hai xe bằng tổng điện | 3.2, 3.3, 3.4, 4.4 |
| `public-driver/src/driver.cpp` | Gọi thẳng hàm theo tên case ở `argv[1]`; không gọi `readSessions` | 3.1, 3.2, 3.4 |
| `public-driver/cases/normalize/expected` | `normalizePlate` | 3.1 |
| `public-driver/cases/fee/expected` | `calculateFee`: ví dụ, đầu vào sai, biên giờ cao điểm, khối 30 phút, mức trần, hai bước làm tròn | 3.2 |
| `public-driver/cases/average/expected` | `averageEnergy`, in 3 chữ số thập phân | 3.4 |

`edge-lines/input.txt` cố ý trộn `\r\n` và `\n`: không mở rồi lưu bằng trình soạn thảo tự đổi ký tự xuống dòng.

| Vai trò | Trạng thái |
|---|---|
| Người viết `expected` | AI soạn từ đề |
| Người kiểm chéo (O8) | |
