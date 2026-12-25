import type { AssessmentView } from "@/interface/assessment.interface";
import type { SubmissionAssessmentStatus } from "@/interface/submission.interface";

export const NOT_ENOUGH_EVIDENCE = "Chưa đủ bằng chứng";

// null is "not enough evidence", never 0%. Rounded down, so a value under its threshold is
// not printed as equal to it; 1e-9 is the tolerance of the grading and keeps 0.57 at 57%.
export function formatAttainment(value: number | null): string {
  return value === null ? NOT_ENOUGH_EVIDENCE : `${Math.floor((value + 1e-9) * 100)}%`;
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

// Reasons that say by themselves what did not happen.
const REVIEW_SENTENCES = new Map([
  [
    "no_room_for_code",
    "AI không đọc code: phần mô tả tiêu chí đã chiếm hết giới hạn của prompt.",
  ],
  ["internal_error", "AI gặp lỗi khi đọc code; các phần chấm tự động khác vẫn đầy đủ."],
]);

// Why the model did not grade the code; null when it did.
export function reviewProblemText({
  status,
  reason,
  linesSent,
  linesTotal,
}: AssessmentView["review"]): string | null {
  if (status === "done") return null;
  // No prompt was built, so the criteria did not fill it.
  if (reason === "no_room_for_code" && linesTotal === null) {
    return "AI không đọc code: mọi tệp nộp đều quá lớn.";
  }
  // Nothing was left to cite. Blank lines count as sent, hidden ones do not.
  if (status === "skipped" && reason === null && linesSent !== null) {
    return linesSent === linesTotal
      ? "AI không đọc code: mọi dòng đều trống."
      : "AI không đọc code: mọi dòng đều trống hoặc bị che vì có thể chứa danh tính.";
  }
  const sentence = reason !== null && REVIEW_SENTENCES.get(reason);
  if (sentence) return sentence;
  const verb = status === "failed" ? "không đọc được" : "không đọc";
  return `Mô hình ${verb} bài này: ${reviewReasonText(reason)}.`;
}

// Lines are missing because they were hidden, or because the code, one long line or the criteria used
// up the limit. The counts do not say which, so the text names both and blames nobody.
const partialRead = (linesSent: number, linesTotal: number) =>
  `AI chỉ đọc trọn ${linesSent}/${linesTotal} dòng code; phần còn lại bị che vì có thể chứa danh tính hoặc vượt giới hạn đầu vào.`;

export function partialReadText(
  linesSent: number,
  linesTotal: number,
  criteria: AssessmentView["criteria"],
): string {
  const text = partialRead(linesSent, linesTotal);
  const graded = criteria.filter((c) => c.evidence === "review");
  if (graded.some((c) => c.aiLevel !== null)) return `${text} Mức AI đề xuất có thể thiếu căn cứ.`;
  // The AI grades and comments together. A comment alone means that its level was withheld,
  // which happens when it read less than half (`_MIN_READ_RATIO` in ai/pipelines/review/run.py).
  if (graded.some((c) => c.aiComment !== null)) {
    return `${text} AI đọc chưa tới một nửa bài nên không đề xuất mức.`;
  }
  return text;
}

// The report shows the student no level of the AI, only comments.
export const studentPartialReadText = (linesSent: number, linesTotal: number): string =>
  `${partialRead(linesSent, linesTotal)} Nhận xét có thể thiếu.`;
