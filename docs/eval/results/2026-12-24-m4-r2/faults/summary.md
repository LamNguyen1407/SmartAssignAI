# M4: Bộ bài lỗi cài sẵn

- commit: 43d0b1e298240602e41690c88c40f8a40209a968
- ngày: 2026-12-23
- image: gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779
- kiến trúc: image arm64, máy chủ Docker arm64
- giới hạn chạy: 1.0 s, 256 MiB, 64 tiến trình, output 1048576 byte
- giới hạn biên dịch: 60 s, 1024 MiB
- giới hạn sanitizer: 3.0 s, 1024 MiB

Mã thoát 0: mọi bài cho kết quả mong đợi.

Đúng hoàn toàn nhãn của manifest: 15/15 bài (kể cả lời giải đúng). Không đo được: 0.

Mỗi nhãn chỉ có vài biến thể (TP + FN) do người viết nhãn tự soạn. Phải kiểm chéo nhãn và `expected` (O8, `fixtures/sample-tests/README.md`) trước khi dùng số này trong luận văn.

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
