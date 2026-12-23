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
