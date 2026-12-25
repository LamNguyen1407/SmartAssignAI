// The wording still needs the repo owner's approval before release (O8).
// `kept` lists what C8 leaves in place: the dialog must not promise more than the server does.
export const ERASURE_NOTICE = {
  title: "Xoá tài khoản và dữ liệu của bạn?",
  deletedTitle: "Sẽ xoá",
  deleted: [
    "Lịch sử hỏi đáp",
    "Câu bạn đã chuyển cho giảng viên",
    "Thông báo",
    "Bài nộp cùng kết quả chấm",
    "Tài khoản",
  ],
  irreversible: "Không khôi phục được sau khi xoá.",
  keptTitle: "Còn giữ",
  kept: [
    "Bài do giảng viên tải lên cho cả lớp",
    "Mục FAQ giảng viên đã soạn, có thể chứa câu chữ của bạn",
    "Nháp gợi ý cải tiến đề, chỉ dựa trên số tổng hợp của lớp",
    "Nhật ký kỹ thuật ở Langfuse: mã giả danh, thời điểm, model, số token; không có chữ câu hỏi",
    "Bản sao lưu đã xuất trước lúc xoá",
    "Chữ đã gửi nhà cung cấp LLM",
  ],
  retention: "Hiện chưa có thời hạn lưu cho phần còn giữ.",
} as const;
