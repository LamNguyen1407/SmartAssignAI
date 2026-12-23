import type { NotificationView } from "@/interface/lecturerLoop.interface";

export function notificationText(n: NotificationView): string {
  if (n.kind === "spec_updated") return `Đề đã cập nhật lên phiên bản ${n.payload.version}`;
  return n.payload.status === "answered"
    ? "Giảng viên đã trả lời câu hỏi bạn chuyển"
    : "Giảng viên đã xem câu hỏi bạn chuyển";
}
