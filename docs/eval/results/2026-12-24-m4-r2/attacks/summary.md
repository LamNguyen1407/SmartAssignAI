# M4: Bộ bài tấn công sandbox

- commit: 43d0b1e298240602e41690c88c40f8a40209a968
- ngày: 2026-12-23
- image: gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779
- kiến trúc: image arm64, máy chủ Docker arm64
- giới hạn chạy: 1.0 s, 256 MiB, 64 tiến trình, output 1048576 byte
- giới hạn biên dịch: 60 s, 1024 MiB
- giới hạn sanitizer: 3.0 s, 1024 MiB

Mã thoát 0: mọi bài cho kết quả mong đợi.

Bị chặn: 18/18. Lọt: 0. Không đo được: 0.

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
