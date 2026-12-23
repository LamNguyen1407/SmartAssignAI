import type { BulkSkipReason } from "@/interface/assessment.interface";
import type { CriterionEvidence, StaticRule } from "@/interface/criterion.interface";

export const EVIDENCE_LABELS: Record<CriterionEvidence, string> = {
  tests: "Chạy test",
  static: "Phân tích tĩnh",
  review: "Đọc code",
};

export const STATIC_RULE_LABELS: Record<StaticRule["kind"], string> = {
  sanitizer_clean: "Không có lỗi bộ nhớ khi chạy test",
  cppcheck_no_errors: "cppcheck không báo lỗi mức error",
  max_cyclomatic: "Độ phức tạp của mỗi hàm không vượt giới hạn",
};

export const SOURCE_LABELS: Record<"student" | "bulk", string> = {
  student: "Sinh viên",
  bulk: "Cả lớp",
};

export const BULK_SKIP_LABELS: Record<BulkSkipReason, string> = {
  no_files: "Thư mục không có tệp phải nộp nào",
  file_too_large: "Có tệp quá lớn",
  duplicate_file: "Có hai tệp trùng tên",
  too_many_students: "Vượt số bài tối đa của một lần tải lên",
  label_too_long: "Tên thư mục dài quá 100 ký tự",
};
