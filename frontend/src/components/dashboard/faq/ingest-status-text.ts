import { describeIngestCode } from "@/const/ingest-codes";
import type { FaqView } from "@/interface/lecturerLoop.interface";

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
      const reason = describeIngestCode("error", faq.ingestError?.code ?? "internal_error");
      // There is no retry route: a revision makes a new entry and loads that one.
      const text = `Bot chưa có câu trả lời này. Nạp lỗi: ${reason} Bấm Sửa rồi lưu để nạp lại.`;
      return faq.revisionOf
        ? `${text} Mục cũ đã được rút, nên hiện không có câu trả lời nào cho câu hỏi này.`
        : text;
    }
  }
}
