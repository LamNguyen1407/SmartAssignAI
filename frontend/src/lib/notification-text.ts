import type { NotificationView } from "@/interface/lecturerLoop.interface";

export function notificationText(n: NotificationView): string {
  if (n.kind === "spec_updated") return `Đề đã cập nhật lên phiên bản ${n.payload.version}`;
  if (n.payload.status !== "answered") return "Giảng viên đã xem câu hỏi bạn chuyển";
  return n.payload.faq === null // the entry was retired, and the note says so
    ? "Câu trả lời cho câu hỏi bạn chuyển đã được rút"
    : "Giảng viên đã trả lời câu hỏi bạn chuyển";
}
