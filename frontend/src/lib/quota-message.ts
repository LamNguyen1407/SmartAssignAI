export interface ApiErrorDetails {
  limit?: number;
  resetAt?: string;
}

export const DAILY_QUOTA_FALLBACK =
  "Bạn đã dùng hết lượt hỏi của hôm nay. Hãy quay lại vào ngày mai.";

// "HH:mm ngày dd/MM" in Vietnam time, whatever the time zone of the machine;
// null when `resetAt` is not a date.
export function formatQuotaReset(resetAt: string): string | null {
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")} ngày ${part("day")}/${part("month")}`;
}

export function quotaExceededMessage(details?: ApiErrorDetails): string {
  const reset = details?.resetAt ? formatQuotaReset(details.resetAt) : null;
  if (!reset) return DAILY_QUOTA_FALLBACK;
  const questions = details?.limit === undefined ? "câu hỏi" : `${details.limit} câu hỏi`;
  return `Bạn đã dùng hết ${questions} của hôm nay. Bạn có thể hỏi tiếp từ ${reset} (giờ Việt Nam).`;
}
