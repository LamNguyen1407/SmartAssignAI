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
    "Nhật ký kỹ thuật ở Langfuse: mã giả danh, mã yêu cầu, thời điểm, tên bước, model, số token và đánh giá Đúng/Sai của bạn cho câu trả lời; không có chữ câu hỏi",
    "Bản sao lưu đã xuất trước lúc xoá",
    "Chữ đã gửi nhà cung cấp LLM",
  ],
  retention: "Hiện chưa có thời hạn lưu cho phần còn giữ.",
} as const;

export const DELETION_RESULTS = {
  erased: "Đã xoá tài khoản.",
  pending: "Đã xoá tài khoản. Kết quả chấm còn lại sẽ được hệ thống tự xoá sau.",
  // The answer was lost, or the session ended before one came.
  unconfirmed:
    "Chưa xác nhận được việc xoá tài khoản. Hãy đăng nhập lại: nếu tài khoản còn, hãy chọn “Xoá tài khoản và dữ liệu của tôi” lần nữa.",
} as const;

// A server error or a lost answer: calling again deletes what is left (C8).
export const DELETION_UNFINISHED =
  "Một phần dữ liệu có thể đã bị xoá. Hãy chọn “Xoá tài khoản và dữ liệu của tôi” lần nữa để xoá nốt.";
