import type { BridgeReportView, ImprovementDraftView } from "@/interface/report.interface";

export const DISTRIBUTION_LABELS = ["0–20%", "20–40%", "40–60%", "60–80%", "80–100%"];

// The server hides a count that comes from 1 to 4 students; it is not 0.
export function formatCount(count: number | null): string {
  return count === null ? "dưới 5 sinh viên" : String(count);
}

export type BridgeRow = BridgeReportView["rows"][number] & { key: string };

export function toBridgeRows({ rows, unmapped }: BridgeReportView): BridgeRow[] {
  const mapped = rows.map((row) => ({ ...row, key: row.section }));
  if (unmapped.questionCount === 0 && unmapped.escalationCount === 0) return mapped;
  return [
    ...mapped,
    {
      ...unmapped,
      key: "unmapped",
      section: "—",
      title: "Không gắn được mục",
      wrongFeedbackRate: null,
      criteria: [],
    },
  ];
}

export function draftStatusLabel({ status }: ImprovementDraftView): string {
  return status === "edited"
    ? "AI tạo, giảng viên đã sửa"
    : "Nháp do AI tạo — giảng viên kiểm tra trước khi dùng";
}
