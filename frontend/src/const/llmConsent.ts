// Wording version 3 (M5 plan). Points 4 and 5 still need the repo owner's approval before release.
// `version` equals the backend's LLM_CONSENT_VERSION.
export const LLM_CONSENT_VI = {
  version: 3,
  title: "Trước khi dùng trợ lý AI",
  points: [
    "Câu hỏi, lịch sử hội thoại và nội dung đề bài được gửi tới Google Gemini để tạo câu trả lời; khi Gemini lỗi, một phần yêu cầu (ví dụ tóm tắt hội thoại) có thể chuyển sang nhà cung cấp dự phòng Groq.",
    "Hệ thống dùng gói miễn phí của Google Gemini: theo điều khoản của gói này, Google có thể dùng dữ liệu gửi lên để cải thiện sản phẩm của họ.",
    "Nhà cung cấp AI không nhận tài khoản của bạn; trace kỹ thuật chỉ mang một mã giả danh. Hệ thống tự che email, số điện thoại và mã số sinh viên có ghi nhãn nhưng không che họ tên: đừng ghi họ tên, mã số sinh viên hay thông tin cá nhân khác vào câu hỏi.",
    "Câu hỏi và câu trả lời được lưu trong hệ thống (nhóm phát triển xem được để kiểm tra chất lượng) cho tới khi bạn xoá cuộc hội thoại; riêng câu hỏi bạn chuyển cho giảng viên, kèm câu trả lời của bot, vẫn được giữ lại sau khi xoá và có thể trở thành mục FAQ của cả lớp, không kèm tên bạn; sinh viên xoá được tài khoản và dữ liệu bằng mục “Xoá tài khoản và dữ liệu của tôi” trong menu tài khoản ở góc trên bên phải, một số phần vẫn được giữ lại như hộp xác nhận liệt kê.",
    "Khi bạn nộp bài ở chế độ đánh giá, mã nguồn trong các tệp phải nộp cũng được gửi tới các nhà cung cấp trên để viết nhận xét nháp. Trước khi gửi, hệ thống ẩn những dòng khớp với họ tên, email hoặc mã số trong tài khoản của bạn, nhưng có thể sót: đừng ghi thông tin cá nhân trong bài. Giảng viên duyệt và có thể sửa nhận xét trước khi bạn thấy. Tự kiểm tra trước khi nộp không gửi bài cho nhà cung cấp AI.",
  ],
  accept: "Tôi đồng ý",
} as const;
