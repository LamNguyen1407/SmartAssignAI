import { SOURCE_LABELS } from "@/const/assessment-labels";
import { JOB_ERROR_LABELS, STAGE_LABELS } from "@/const/self-check-labels";
import type { SubmissionListItem } from "@/interface/submission.interface";
import { assessmentStatusLabel, formatAttainment, isPending } from "./assessment";

export function queueRefetchInterval(items: SubmissionListItem[] | undefined): number | false {
  return items?.some((item) => isPending(item.status)) ? 5000 : false;
}

export interface QueueRow {
  id: string;
  name: string;
  source: string;
  createdAt: string;
  isLatest: boolean;
  grading: string;
  // What to do about a submission that could not be graded.
  problem: string | null;
  review: string | null;
  assessmentId: string | null;
  outcomes: { code: string; text: string; met: boolean | null }[];
}

function gradingText({ status, stage }: SubmissionListItem): string {
  if (status === "done") return "Xong";
  if (status === "failed") return "Chấm lỗi";
  return STAGE_LABELS[stage ?? "queued"] ?? "Đang chấm";
}

// The student sees only "received", so the lecturer has to pass this on (D54).
function problemText({ status, errorCode }: SubmissionListItem): string | null {
  if (status !== "failed") return null;
  return errorCode !== null && errorCode in JOB_ERROR_LABELS
    ? "Bộ test hoặc bộ khởi đầu có lỗi; sửa xong thì bài này cần được nộp lại."
    : "Bài này cần được nộp lại.";
}

export function toQueueRow(item: SubmissionListItem): QueueRow {
  return {
    id: item.id,
    name: item.studentLabel ?? "Không có tên",
    source: SOURCE_LABELS[item.source],
    createdAt: item.createdAt,
    isLatest: item.isLatest ?? false,
    grading: gradingText(item),
    problem: problemText(item),
    review: item.assessmentStatus ? assessmentStatusLabel(item.assessmentStatus) : null,
    assessmentId: item.assessmentId ?? null,
    outcomes: (item.outcomeSummary ?? []).map(({ code, attainment, met }) => ({
      code,
      text: formatAttainment(attainment),
      met,
    })),
  };
}
