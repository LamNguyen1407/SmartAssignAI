# M6 — câu hỏi cần quyết và việc cần chủ repo

> Phần của [chỉ mục M6](2026-12-11-m6-index.md). Plan viết theo cột "Mặc định"; trả lời khác thì người điều phối sửa task ở cột "Ảnh hưởng" trước khi phát lane.

## A. Câu hỏi

| # | Câu hỏi | Mặc định | Giá nếu sai | Ảnh hưởng | Ai trả lời |
|---|---|---|---|---|---|
| Q1 | Chạy hệ thống cho buổi bảo vệ ở đâu? **Quyết cùng O6** (xem dưới bảng) | Laptop của nhóm, stack sau Caddy. VM (Azure for Students, B2als_v2, image GHCR, tên miền sslip.io) chỉ là runbook, dựng khi cần demo công khai | Bảo vệ đòi link công khai mà chưa dựng VM: mất khoảng một ngày làm theo `docs/deploy/vm.md`, cần thẻ sinh viên Azure | M6f T3–T7, M6g T6 | chủ repo |
| Q2 | Ai chấm tay, bao nhiêu bài, để đo đồng thuận? | 24 bài nhóm tự viết trên đề mẫu; hai thành viên chấm độc lập; ghi rõ giới hạn trong kết quả | Mẫu nhỏ và người chấm là tác giả: khoảng tin cậy của kappa rộng, hội đồng có thể hỏi. Tìm được một giảng viên chấm thì thay ngay, không đổi công cụ | M6a, M6g T5 | chủ repo |
| Q3 | Thêm route `/v1/reports/improvement-draft` và collection `improvementdrafts`? | Duyệt. Đây là phần cắt đầu tiên nếu thiếu thời gian (P28) | Không duyệt: bỏ M6b, M6d T2, M6e T3; bảng nối và báo cáo vẫn đủ hàng M6 trừ chữ "nháp gợi ý" | M6b, M6d T2, M6e T3 | người điều phối |
| Q4 | Giới hạn request khi cả lớp chung một IP? | **Đã quyết (P49):** hai bộ số. Laptop/lab: 20 mỗi phút theo tài khoản, 600 mỗi phút theo IP. VM công khai: thêm giới hạn đăng nhập, đăng ký, đặt lại mật khẩu và cờ an toàn là hằng | Phòng lab lớn hơn 100 máy đăng nhập cùng phút: tăng `AUTH_IP_LIMIT_PER_MINUTE` | m6i T1, T2, M6f T3 | đã trả lời |
| Q5 | Mở lại bài có tự báo đề mới không? Rút được tóm tắt sai không? | Có, và chỉ báo khi đề khác với đề sinh viên thấy lần mở trước. Cho rút, sửa cả thông báo đã gửi | Không làm: sinh viên không biết đề đổi nếu giảng viên quên xác nhận lại; tóm tắt sai chỉ thay được, không gỡ được | m6i T3, T4, m6j T1 | người điều phối |
| Q6 | Admin có xem được báo cáo lớp không? | Có, giống trang câu hỏi của M3 | Muốn cấm: thêm một điều kiện ở `ReportService`, sửa hai test | M6c | người điều phối |
| Q7 | Xoá dữ liệu gồm những gì, nói gì với sinh viên? | **Phần kỹ thuật đã quyết (P47):** xoá tài khoản, hội thoại, câu chuyển, thông báo, hạn mức, bài tự nộp cùng job chấm ở `ai-api`. Giữ và nói rõ: bài giảng viên tải cả lớp, FAQ, nháp cải tiến, trace Langfuse, bản sao lưu cũ, chữ đã gửi nhà cung cấp LLM. **Câu chữ chờ chủ repo** | Trace còn mã giả danh, thời điểm, model, số token (không có chữ câu hỏi: `ai/app/tracing.py:3-4`). Nếu quy định đòi xoá: lưu `traceId` và gọi API xoá của Langfuse trước khi xoá tin nhắn, thêm khoảng một task | M6d T3–T4, M6e T4 | chủ repo (câu chữ) |
| Q8 | Có đặt thời hạn lưu dữ liệu không? | Chưa đặt; hộp thoại xoá và thông báo nói rõ "chưa có thời hạn" | Đặt sau: thêm TTL index, dữ liệu cũ bị xoá khi index tạo xong nên phải báo trước | — | chủ repo |
| Q9 | Máy triển khai là amd64 hay arm64? | amd64 | arm64: phải sửa OLD-6 và kiểm lại image `gcc`, `cppcheck` trước | M6f T7 | chủ repo |
| Q10 | CI chạy demo trọn vòng ở đâu, bao lâu? | Chỉ trên `main` và khi bấm chạy tay; trần 45 phút. CD chờ CI xanh (P53); trước lần đẩy đầu, demo phải đạt hai lần cục bộ | Chạy cả ở pull request: mỗi lần thêm khoảng 10–20 phút (ước lượng, chưa đo) | M6g T4 | người điều phối |
| Q11 | Commit kết quả giai đoạn 2 vào repo công khai ở mức nào? | Bài và phiếu do nhóm tự viết: commit đủ. Có bất kỳ bài của người khác: chỉ số tổng hợp (`--aggregate-only`) | Commit nhầm bài của người khác lên repo công khai không rút lại được | M6g T5 | chủ repo |
| Q12 | Đề nạp trước M6 có phải nạp lại không? | **Đã quyết (P52):** không nạp lại; chạy `python -m app.reembed` (hoặc route C19) một lần, chỉ với đề dài đang dùng chế độ truy hồi. FAQ không cần | Quên chạy: câu hỏi về đề đó báo "chưa tìm được trong đề" cho tới khi chạy | m6h T3, T4, m6i T12 | đã trả lời |

Bốn câu nên trả lời trước tiên: Q1 (cùng O6), Q2, Q3, Q5.

### Q1 và O6 vướng nhau

Demo bảo vệ trên laptop chỉ nghe ở `127.0.0.1`, còn khảo sát cần khoảng 15 sinh viên vào được. Không thể vừa giữ "chỉ laptop" vừa mời sinh viên tự dùng từ xa. Chọn một:

| Lựa chọn | Được | Mất |
|---|---|---|
| A (đề xuất). Demo trên laptop; **mở VM** cho khảo sát | Sinh viên tự dùng ở nhà; có link công khai dự phòng cho buổi bảo vệ | Cần O10, O12, O13, O15, và `public_gate.py` đạt; khoảng một ngày làm theo `vm.md` (ước lượng); tốn tín dụng Azure |
| B. Chỉ laptop; khảo sát là buổi có người trông, từng sinh viên một trên máy của nhóm, database riêng xoá sau buổi | Không cần VM, không có rủi ro công khai | Ít người hơn, mất nhiều giờ của nhóm; người trông làm lệch câu trả lời |
| C. Bỏ khảo sát | Không tốn gì | Thiếu một phần của hàng M6 trong spec mục 17 |

Chưa trả lời thì mọi task vẫn chạy: không task nào cần VM.

## B. Cần chính chủ repo

Không task nào làm các việc này; chúng là bước trong runbook. "Hạn" là lúc thiếu nó thì việc dừng.

| # | Việc | Hạn | Nơi hướng dẫn |
|---|---|---|---|
| O1 | Điền và commit `ai/evaluation/thresholds/phase2.json`, rồi viết 24 bài trên đề mẫu, trải đều chất lượng, không chép bài sinh viên | Runbook giai đoạn 2 bước 2, 3 | `docs/eval/runbook-phase2.md` |
| O2 | Hai người chấm độc lập **trước khi** công cụ chạy; sau đó một người gắn nhãn nhận xét và chỗ được trích | Bước 5 và 9 | như trên |
| O3 | Key Gemini, Groq, Langfuse thật trong `deploy/.env` (runbook nạp bằng `set -a; . deploy/.env; set +a`); chạy các lượt có nhà cung cấp thật | Bước 7; buổi demo thật | như trên, `docs/deploy/laptop.md` |
| O4 | Cho kéo và build hai image sandbox trên Colima dùng chung | Trước M6f T5 | `deploy/README.md` |
| O5 | Quyết commit kết quả đo (Q11), tự chạy `git push` | Bước 6 (phiếu) và 11; khi đóng M6 | như trên |
| O6 | Mời khoảng 15 sinh viên và ít nhất một giảng viên, tạo Google Form (tắt thu email), chọn ngày; **quyết cùng Q1** | Trước khảo sát | `docs/eval/survey/README.md` |
| O7 | Duyệt lời đồng ý dùng LLM (M5 nâng lên bản 3), đối chiếu Luật 91/2025/QH15 (chưa kiểm chứng) | Trước khi người thật dùng | như trên |
| O8 | Duyệt câu chữ về dữ liệu giữ lại khi xoá (`ERASURE_NOTICE`) và thông báo quyền riêng tư (Q7) | Trước khảo sát | M6e T4 |
| O9 | Chính sách thời hạn lưu (Q8). Atlas Free có 512 MB: `atlas-migration.md` ghi cách theo dõi và mức báo 350 MB | Không chặn; trước khi đủ 350 MB | M6f T7 |
| O10 | Đổi ba secret đã lộ (spec mục 12.1) nếu chưa đổi | Trước khi mở VM | `docs/deploy/vm.md` |
| O11 | Tăng CPU, RAM của Colima nếu bảng RAM ở M6f T5 đòi (dừng mọi container trên máy) | M6f T5 nếu thiếu | `docs/deploy/laptop.md` |
| O12 | Tài khoản Azure for Students hoặc VM khác, khoá SSH, tên miền | Runbook VM bước 1–3 | `docs/deploy/vm.md` |
| O13 | Secret và biến GitHub: `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_ENABLED`; GitHub Environment `production` (bật duyệt tay nếu muốn); package GHCR đổi sang public hoặc token chỉ đọc trên VM | Sau khi đẩy | `.github/workflows/cd.yml` |
| O14 | Duyệt thời gian CI (Q10), xem lần chạy đầu trên trình duyệt | Sau khi đẩy | — |
| O15 | Atlas: xoá ba index cũ, tạo index mới, user ít quyền cho `runner`, danh sách IP | Trước khi mở VM | `docs/deploy/atlas-migration.md` |
| O16 | Chạy xuất dữ liệu trước buổi bảo vệ | Trước buổi bảo vệ | `docs/deploy/backup.md` |
| O17 | Ngày bảo vệ, ngân sách, có demo công khai không (câu hỏi mở của spec mục 20) | Trước khi quyết cắt phạm vi | — |
| O18 | Khoá tập đánh giá A2, chốt GUARD-008, -030, -031, -033 | Trước khi chạy lại số giai đoạn 1 | `docs/eval/runbook-m2.md` |
| O19 | Đặt `DEMO_PASSWORD` trên máy demo (CI tự sinh) | M6g T2 | `docs/demo/script.md` |
| O21 | (tuỳ chọn, người điều phối **không** duyệt thay) Ngoại lệ trong `CLAUDE.md` cho `docker compose … config` không lọc. Mặc định không cần: `check-compose.sh` lọc qua `jq` còn tên khoá, nên luật giữ nguyên và không task nào chờ | Không chặn | M6f T2 |
| O22 | Chọn chạy `runner` trên laptop (mặc định) hay trên VM | Trước khi mở VM | `docs/deploy/vm.md` |
| O20 | Cho tải qua mạng: extra `eval`, `caddy:2.11.9`, `node:22-bookworm-slim`, Chromium | Lần đầu mỗi thứ | M6a T1, M6f T2, M6g T2 |

Nguồn gói miễn phí: [Azure for Students](https://azure.microsoft.com/en-us/free/students), [cỡ Basv2](https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/basv2-series), [GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry), [giới hạn Atlas Free](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/), [sslip.io, nip.io](https://nip.io/). Giá và hạn mức đổi theo thời gian: đọc lại trước khi đăng ký.
