// Wording version 2, approved by the repo owner on 2026-12-13 (index gate O7).
// `version` equals the backend's LLM_CONSENT_VERSION; M5 raises both to 3 together.
export const LLM_CONSENT_VI = {
  version: 2,
  title: "Trước khi dùng trợ lý AI",
  points: [
    "Câu hỏi, lịch sử hội thoại và nội dung đề bài được gửi tới Google Gemini để tạo câu trả lời; khi Gemini lỗi, một phần yêu cầu (ví dụ tóm tắt hội thoại) có thể chuyển sang nhà cung cấp dự phòng Groq.",
    "Hệ thống dùng gói miễn phí của Google Gemini: theo điều khoản của gói này, Google có thể dùng dữ liệu gửi lên để cải thiện sản phẩm của họ.",
    "Nhà cung cấp AI không nhận tài khoản của bạn; trace kỹ thuật chỉ mang một mã giả danh. Hệ thống tự che email, số điện thoại và mã số sinh viên có ghi nhãn nhưng không che họ tên: đừng ghi họ tên, mã số sinh viên hay thông tin cá nhân khác vào câu hỏi.",
    "Câu hỏi và câu trả lời được lưu trong hệ thống (nhóm phát triển xem được để kiểm tra chất lượng) cho tới khi bạn xoá cuộc hội thoại; hiện chưa có nút xoá toàn bộ dữ liệu.",
  ],
  accept: "Tôi đồng ý",
} as const;
