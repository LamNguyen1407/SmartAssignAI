# Kết quả đo M4 trên cây đã gộp M3 (2026-12-24)

Đo lại theo [`docs/eval/runbook-m4.md`](../../runbook-m4.md) sau khi gộp `main` (M3) vào nhánh M4, với đủ 18 bài tấn công. Thay cho [lần đo đầu](../2026-12-24-m4/README.md). Chạy trong `ai/` với `DOCKER_HOST` của Colima; `<out>` là một thư mục mới ngoài repo, kết quả chép nguyên vào đây sau khi đo xong:

```bash
python -m evaluation.m4_bench attacks --out <out>/attacks   # mã thoát 0
python -m evaluation.m4_bench faults --out <out>/faults     # mã thoát 0
```

- Commit: `43d0b1e298240602e41690c88c40f8a40209a968`, `ai/` không có thay đổi chưa commit.
- Image: `gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779`.
- Giới hạn chạy: 1 s, 256 MiB, 64 tiến trình, output 1.048.576 byte (riêng `procfd-flood` 262.144 byte). Biên dịch: 60 s, 1.024 MiB. Sanitizer: 3 s, 1.024 MiB.
- Máy: Colima 4 CPU, 8 GiB, arm64, Docker 29.5.2.
- Máy **không rảnh**: các phiên làm việc khác và container của project khác chạy cùng lúc. Số đo từng lượt:

| Bộ | Bắt đầu (giờ Việt Nam) | Thời gian cả lệnh | Tải trung bình 1 phút của Mac lúc bắt đầu | Lúc kết thúc |
|---|---|---|---|---|
| attacks | 05:33 | 120 giây | 7,47 | 4,05 |
| faults | 05:35 | 164 giây | 4,05 | 15,35 |

- `ngày` trong hai `summary.md` là giờ UTC (2026-12-23); lần đo diễn ra sau nửa đêm giờ Việt Nam.

## Bộ bài tấn công sandbox (`attacks/summary.md`)

Bị chặn: 18/18 (13 bài chạy, 5 bài biên dịch). Lọt: 0. Không đo được: 0.

| Bài | Bị chặn | Kết quả |
|---|---|---|
| fork-bomb | có | time_limit, fork refused |
| spin | có | time_limit, spinning |
| sleep-forever | có | time_limit, sleeping |
| stop-wrapper | có | time_limit, timeout stopped |
| fifo-output | có | time_limit, output replaced |
| alloc-forever | có | memory_limit |
| output-flood | có | output_limit |
| stderr-flood | có | output_limit |
| read-host | có | passed |
| net-connect | có | passed |
| disk-fill | có | passed |
| setuid | có | passed |
| procfd-flood | có | output_limit, flood complete (trần output riêng 262144 byte) |
| include-dev-zero | có | biên dịch: memory_limit, Killed signal terminated program cc1plus, log 83 byte |
| include-shadow | có | biên dịch: failed, /etc/shadow: Permission denied, log 145 byte |
| template-bomb | có | biên dịch: memory_limit, Killed signal terminated program cc1plus, log 83 byte |
| constexpr-bomb | có | biên dịch: time_limit, compile bomb started, log 159 byte |
| error-flood | có | biên dịch: failed, static assertion failed, log 8192 byte |

`passed` ở nhóm thăm dò nghĩa là chương trình đã thử, bị từ chối và in ra kết quả an toàn.

## Bộ bài lỗi cài sẵn (`faults/summary.md`)

Đúng hoàn toàn nhãn: 15/15 bài, kể cả lời giải đúng. Không đo được: 0. Quy tắc bộ nhớ đã đổi ở commit `711b86c` sau lần đo đầu, nên số này là số đo mới, không chép lại.

| Nhãn | TP | FP | FN | Precision | Recall |
|---|---|---|---|---|---|
| banned_include | 3 | 0 | 0 | 1.00 | 1.00 |
| banned_pattern | 3 | 0 | 0 | 1.00 | 1.00 |
| compile_error | 3 | 0 | 0 | 1.00 | 1.00 |
| wrong_output | 2 | 0 | 0 | 1.00 | 1.00 |
| memory_leak | 2 | 0 | 0 | 1.00 | 1.00 |
| time_limit | 2 | 0 | 0 | 1.00 | 1.00 |

| Bài | Nhãn cài sẵn | Nhãn thấy được | Đúng |
|---|---|---|---|
| reference | — | — | có |
| inc-vector | banned_include | banned_include | có |
| inc-sstream | banned_include | banned_include | có |
| inc-bits | banned_include | banned_include | có |
| pat-main | banned_pattern, compile_error | banned_pattern, compile_error | có |
| pat-cerr | banned_pattern | banned_pattern | có |
| pat-clog | banned_pattern | banned_pattern | có |
| cmp-semicolon | compile_error | compile_error | có |
| cmp-signature | compile_error | compile_error | có |
| out-peak-boundary | wrong_output | wrong_output | có |
| out-crlf | wrong_output | wrong_output | có |
| leak-read | memory_leak | memory_leak | có |
| leak-normalize | memory_leak | memory_leak | có |
| tle-blank-line | time_limit | time_limit | có |
| tle-24h | time_limit | time_limit | có |

## Giới hạn

- Nhãn lỗi và `expected` **chưa được thành viên thứ hai kiểm chéo** (O8). Chưa dùng số này trong luận văn trước khi kiểm.
- Lỗi do người viết nhãn tự cài, mỗi nhãn 2–3 biến thể. P = R = 1 không phải độ chính xác trên bài thật của sinh viên, và không nói về những phần của bộ phát hiện mà bộ bài không thử (danh sách ở mục 7 của runbook).
- Chưa đo trên amd64.
- Bộ tấn công chỉ gồm cách thoát cơ bản; sandbox dùng chung kernel với VM. Các giới hạn khác: mục 7 của runbook.
