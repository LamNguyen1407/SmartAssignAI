# ADR 001 — Tách toàn bộ AI sang một service Python

Ngày: 2026-12-10 · Trạng thái: đã chọn (chủ đồ án quyết định)

## Bối cảnh

Bản cũ đặt pipeline hỏi đáp trong `backend/src/modules/chat/chat.service.ts` (1030 dòng, gọi thẳng SDK Gemini và Groq), còn chunking và embedding ở một file Python (`test.py`). Giai đoạn 2 cần thêm chạy code C++, phân tích tĩnh, LLM đọc code và bộ đánh giá.

## Lựa chọn

NestJS giữ auth, phân quyền, CRUD và lưu hội thoại. Một service Python (`ai/`, FastAPI) giữ nạp tài liệu, trả lời, kiểm soát đầu ra, đánh giá bài làm và bộ đánh giá.

Đã cân nhắc và không chọn:
- Một backend NestJS chia module, Python chỉ chạy việc nền: ít viết lại nhất, nhưng thư viện AI và đánh giá của Python phải gọi vòng.
- Microservices đầy đủ: chi phí vận hành quá lớn với đội 2 người.

## Hệ quả

- Viết lại pipeline hỏi đáp bằng Python; NestJS bỏ mọi dependency LLM.
- Có một hợp đồng HTTP nội bộ phải giữ ổn định và phải có test hợp đồng trong CI.
- Stream đi qua hai chặng (AI service → NestJS → trình duyệt).
- Hai bộ công cụ (jest/eslint và pytest/ruff).
- Bốn luật ranh giới trong bản thiết kế (một cửa công khai, AI service không giữ trạng thái hội thoại, mỗi collection một service ghi, code sinh viên chỉ chạy trong `runner`) tồn tại để giữ chi phí này ở mức chịu được.
