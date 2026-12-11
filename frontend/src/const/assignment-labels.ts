import type { AssignmentStatus, IngestStatus } from "@/interface/assignment.interface";

// The M1i E2E tests look for these exact words.
export const ASSIGNMENT_STATUS_LABELS: Record<AssignmentStatus, string> = {
  draft: "Nháp",
  open: "Đang mở",
  archived: "Đã lưu trữ",
};

export const INGEST_STATUS_LABELS: Record<IngestStatus, string> = {
  queued: "Đang chờ",
  running: "Đang nạp",
  ready: "Sẵn sàng",
  failed: "Lỗi",
};
