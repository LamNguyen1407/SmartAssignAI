// Wording pending owner approval (index gate O7). `version` equals the backend's
// LLM_CONSENT_VERSION; M5i raises both together.
export const LLM_CONSENT_VI = {
  version: 1,
  title: "Trước khi dùng trợ lý AI",
  points: [
    "Câu hỏi, lịch sử hội thoại và nội dung đề bài được gửi tới Google Gemini để tạo câu trả lời; khi cấu hình dự phòng, một nhà cung cấp khác (Groq) có thể được dùng.",
    "Hệ thống dùng gói miễn phí của Google Gemini: theo điều khoản của gói này, Google có thể dùng dữ liệu gửi lên để cải thiện sản phẩm của họ.",
    "Hệ thống gửi kèm một mã giả danh thay cho tài khoản của bạn; đừng ghi họ tên, mã số sinh viên hay thông tin cá nhân khác vào câu hỏi.",
    "Câu hỏi và câu trả lời được lưu trong lịch sử chat của bạn và được ghi vết để nhóm phát triển kiểm tra chất lượng.",
  ],
  accept: "Tôi đồng ý",
} as const;
