import type { SubmissionAssessmentStatus } from "@/interface/submission.interface";

export const NOT_ENOUGH_EVIDENCE = "Chưa đủ bằng chứng";

// null is "not enough evidence", never 0%.
export function formatAttainment(value: number | null): string {
  return value === null ? NOT_ENOUGH_EVIDENCE : `${Math.round(value * 100)}%`;
}

export function isPending(status: string): boolean {
  return status === "queued" || status === "running";
}

const STATUS_LABELS: Record<SubmissionAssessmentStatus, string> = {
  draft: "Bản nháp",
  reviewed: "Đã duyệt",
  released: "Đã công bố",
  pending: "Đã nhận",
};

export function assessmentStatusLabel(status: SubmissionAssessmentStatus): string {
  return STATUS_LABELS[status];
}

const REVIEW_REASONS = new Map([
  ["not_allowed", "Bài này không được phép gửi cho mô hình ngôn ngữ"],
  ["disabled", "Bước đọc code đang tắt"],
  ["no_targets", "Không có tiêu chí nào cần đọc code"],
  ["invalid_output", "Mô hình trả kết quả sai định dạng"],
  ["provider_unavailable", "Nhà cung cấp mô hình không phản hồi"],
  ["interrupted", "Tiến trình chấm bị ngắt nhiều lần"],
]);

// The contract may add reasons before this page knows them.
export function reviewReasonText(reason: string | null): string {
  return (reason !== null && REVIEW_REASONS.get(reason)) || "Không rõ lý do";
}
