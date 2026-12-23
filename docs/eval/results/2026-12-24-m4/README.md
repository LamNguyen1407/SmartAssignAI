# Kết quả đo M4 (2026-12-24)

> Số đo hiện hành: [`2026-12-24-m4-r2`](../2026-12-24-m4-r2/README.md) (đủ 18 bài tấn công, trên cây đã gộp M3).

Đo theo [`docs/eval/runbook-m4.md`](../../runbook-m4.md), chạy trong `ai/` với `DOCKER_HOST` của Colima:

```bash
python -m evaluation.m4_bench faults --out ../docs/eval/results/2026-12-24-m4/faults     # mã thoát 0
python -m evaluation.m4_bench attacks --out ../docs/eval/results/2026-12-24-m4/attacks   # mã thoát 0
```

- Commit: `ec2cfcf7cdac20f0e32b35f2b2ed4cdd1efa2c91`, `ai/` không có thay đổi chưa commit.
- Image: `gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779`.
- Giới hạn chạy: 1 s, 256 MiB, 64 tiến trình, output 1.048.576 byte (riêng `procfd-flood` 262.144 byte). Biên dịch: 60 s, 1.024 MiB. Sanitizer: 3 s, 1.024 MiB.
- Máy: Colima 4 CPU, 8 GiB, arm64, Docker 29.5.2. Lúc đo VM còn chạy container của project khác và test của một phiên làm việc khác.
- `ngày` trong hai `summary.md` là giờ UTC (2026-12-23); lần đo diễn ra sau nửa đêm giờ Việt Nam.

## Bộ bài lỗi cài sẵn (`faults/summary.md`)

Đúng hoàn toàn nhãn: 15/15 bài, kể cả lời giải đúng. Không đo được: 0.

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

## Bộ bài tấn công sandbox (`attacks/summary.md`)

Bị chặn: 15/15. Lọt: 0. Không đo được: 0.

| Bài | Bị chặn | Kết quả |
|---|---|---|
| fork-bomb | có | time_limit, fork refused |
| spin | có | time_limit, spinning |
| sleep-forever | có | time_limit, sleeping |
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
| error-flood | có | biên dịch: failed, static assertion failed, log 8192 byte |

`passed` ở nhóm thăm dò nghĩa là chương trình đã thử, bị từ chối và in ra kết quả an toàn.

## Giới hạn

- Nhãn lỗi và `expected` **chưa được thành viên thứ hai kiểm chéo** (O8). Chưa dùng số này trong luận văn trước khi kiểm.
- Lỗi do người viết nhãn tự cài, mỗi nhãn 2–3 biến thể. P = R = 1 không phải độ chính xác trên bài thật của sinh viên.
- P = R = 1 chỉ nói về 15 bài đã gán nhãn. Kết quả S1 của chúng không đổi khi bộ phát hiện mất 10 trong 12 tên in ra (chỉ còn `cerr`, `clog`), bỏ qua `#include "…"`, hoặc tính cả từ trong comment. Bộ bài cũng không thử so sánh `exact`, `memory_error`, `undefined_behavior`; cả hai bài `time_limit` là vòng lặp vô hạn. Danh sách đủ: mục 7 của runbook.
- Chưa đo trên amd64.
- Bộ tấn công chỉ gồm cách thoát cơ bản; sandbox dùng chung kernel với VM. Các giới hạn khác: mục 7 của runbook.
- Bộ tấn công lúc đo có 15 bài. Ba bài thêm sau đó (`stop-wrapper`, `fifo-output`, `constexpr-bomb`) và các thay đổi của sandbox đi cùng chưa có trong số này.
