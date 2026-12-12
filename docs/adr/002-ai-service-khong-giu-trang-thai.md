# ADR 002 — AI service không giữ trạng thái hội thoại; mỗi collection một service ghi

Ngày: 2026-12-10 · Trạng thái: chấp nhận (chủ repo duyệt 2026-12-13)

## Bối cảnh

Hai service dùng chung một cluster MongoDB (Atlas free chỉ có một). Nếu cả hai cùng ghi một collection thì schema bị khoá vào hai codebase, và lỗi dữ liệu không biết của ai.

## Lựa chọn

- NestJS là nơi duy nhất ghi dữ liệu nghiệp vụ: người dùng, môn học, bài tập lớn, tài liệu, hội thoại, FAQ, tiêu chí, bài nộp, bản đánh giá.
- AI service là nơi duy nhất ghi kho tri thức (`KbDocument`, `KbPage`, `KbChunk`) và hàng đợi (`Job`).
- Request trả lời mang theo câu hỏi, lịch sử và tóm tắt; request đánh giá mang theo bản chụp cấu hình bài tập lớn. AI service không đọc collection của NestJS.
- Ngoại lệ: `ai-worker` và `runner` đọc file từ GridFS do NestJS ghi.
- NestJS lấy kết quả job theo kiểu kéo khi client hỏi; không có cron, không có webhook.

## Hệ quả

- Bộ đánh giá gọi đúng endpoint mà người dùng thật gọi, không cần dựng dữ liệu hội thoại trong database.
- Payload lớn hơn (lịch sử, cấu hình đi kèm mỗi request).
- Kết quả job chỉ tới NestJS khi có người hỏi; chấp nhận được vì luôn có một màn hình đang chờ kết quả.
