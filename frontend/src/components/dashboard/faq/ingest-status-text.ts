import type { FaqView } from "@/interface/lecturerLoop.interface";

// Not the texts of a spec: this list has no "Thử lại" button and an entry has no file.
const FAILURE_REASONS: Record<string, string> = {
  provider_unavailable: "Nhà cung cấp AI đang quá tải hoặc tạm ngưng.",
  attempts_exhausted: "Hệ thống đã thử nhiều lần nhưng chưa nạp xong.",
  canceled: "Việc nạp đã bị huỷ.",
};
const OTHER_FAILURE = "Hệ thống gặp lỗi khi nạp.";

export function ingestStatusText(faq: FaqView): string {
  if (faq.status === "retired") {
    return faq.removalPending
      ? "Đang gỡ khỏi kho tri thức: bot có thể còn dùng mục này"
      : "Đã gỡ";
  }
  switch (faq.ingestStatus) {
    case "queued":
    case "running":
      return "Đang nạp: bot chưa dùng được";
    case "ready":
      return "Bot đã dùng được";
    case "failed": {
      const reason = FAILURE_REASONS[faq.ingestError?.code ?? ""] ?? OTHER_FAILURE;
      // There is no retry route: a revision makes a new entry and loads that one.
      const text = `Bot chưa có câu trả lời này. Nạp lỗi: ${reason} Để nạp lại, bấm Sửa rồi lưu, không cần đổi nội dung.`;
      return faq.revisionOf
        ? `${text} Mục cũ đã được rút, nên hiện không có câu trả lời nào cho câu hỏi này.`
        : text;
    }
  }
}
