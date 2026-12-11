import type { AnswerStatus } from "@/interface/chat.interface";

export const ANSWER_STATUS_LABELS: Record<AnswerStatus, string | null> = {
  answered: null,
  general: "Kiến thức chung, không lấy từ đề",
  not_in_spec:
    "Đề không quy định điều này — hãy hỏi giảng viên trên diễn đàn môn học",
  declined_code: "Không viết code thay cho bài làm",
  out_of_scope: "Ngoài phạm vi bài tập lớn",
  low_confidence:
    "Chưa tìm được trích dẫn khớp với đề — hãy kiểm tra lại với đề",
};

// ADR 007: the UI must say how fine the citation is per format.
export const CITATION_GRANULARITY_NOTE =
  "PDF trích tới trang; DOCX, MD, TXT trích tới mục; tài liệu không có tiêu đề trích tới đoạn.";
