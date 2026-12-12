# ADR 003 — Hai chế độ trả lời được đo song song; bỏ semantic cache và vòng tool-calling

Ngày: 2026-12-10 · Trạng thái: chấp nhận (chủ repo duyệt 2026-12-13)

## Bối cảnh

Một đề bài tập lớn dài 10–40 trang, ước chừng 6–22 nghìn token. Nghiên cứu 2025 cho thấy với kho tài liệu nhỏ và tự chứa, đưa cả tài liệu vào context ngang hoặc hơn RAG; RAG vẫn cần khi tài liệu nhiều hoặc hạn mức token thấp (nguồn: `docs/discovery/02-research.md`, mục A1). Bản cũ chỉ có RAG, cộng một semantic cache dùng chung giữa các sinh viên và một vòng tool-calling tối đa 2 bước.

## Lựa chọn

- Hai chế độ sau cùng một hợp đồng: `full_context` (cả đề gắn `ref` ở đầu prompt; `ref` là trang hoặc mục, ADR 007) và `retrieval` (hybrid search + RRF, tuỳ chọn rerank).
- Chọn chế độ theo kích thước đề so với một ngân sách token cấu hình được; bộ đánh giá ép được chế độ.
- M1 chỉ có `full_context`; chọn chế độ, `retrieval` và FAQ làm ở M2/M3.
- Trích dẫn kiểm chứng tất định: model đưa `ref` (trang hoặc mục, ADR 007) và câu trích nguyên văn, server đối chiếu với nội dung của đơn vị đó.
- Bỏ semantic cache: FAQ do giảng viên duyệt thay vai trò của nó.
- Không có lời gọi định tuyến trước câu trả lời: `full_context` tốn một lời gọi LLM mỗi câu hỏi; `retrieval` thêm một lời gọi viết lại câu hỏi từ câu thứ hai của phiên.
- Bỏ vòng tool-calling; thiết kế "truy xuất sẵn rồi cho model tool tra thêm" chỉ là nhánh thử nghiệm A3 trong bộ đánh giá.

## Hệ quả

- Bảng so sánh ba nhánh (bản cũ, `retrieval`, `full_context`) là kết quả học thuật chính của giai đoạn 1.
- `full_context` tốn token đầu vào hơn mỗi câu hỏi và bị chặn bởi hạn mức token mỗi phút của nhà cung cấp. Cache tiền tố không nới được hạn mức đó: tài liệu của Gemini ghi token đã cache vẫn tính 1:1 (nguồn ở mục 9 bản thiết kế).
- Không còn rủi ro trả câu trả lời của người này cho người khác.
- Mất khả năng trả lời tức thì các câu hỏi lặp lại; FAQ bù một phần.
