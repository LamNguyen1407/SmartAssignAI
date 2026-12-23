export const QUOTA_UTC_OFFSET_MINUTES = 420;

const OFFSET_MS = QUOTA_UTC_OFFSET_MINUTES * 60_000;
const DAY_MS = 24 * 60 * 60_000;

// Ngày theo giờ Việt Nam (UTC+7) của `now` và thời điểm 00:00 ngày kế tiếp.
export function quotaDay(now: Date): { day: string; resetAt: Date } {
  const dayIndex = Math.floor((now.getTime() + OFFSET_MS) / DAY_MS);
  return {
    day: new Date(dayIndex * DAY_MS).toISOString().slice(0, 10),
    resetAt: new Date((dayIndex + 1) * DAY_MS - OFFSET_MS),
  };
}
