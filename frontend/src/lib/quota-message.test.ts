import { afterEach, describe, expect, it, vi } from "vitest";
import { DAILY_QUOTA_FALLBACK, formatQuotaReset, quotaExceededMessage } from "./quota-message";

const RESET_AT = "2026-12-11T17:00:00.000Z";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("formatQuotaReset", () => {
  it.each(["UTC", "Asia/Ho_Chi_Minh", "Europe/Berlin"])(
    "shows Vietnam time when the machine is in %s",
    (tz) => {
      vi.stubEnv("TZ", tz);
      expect(formatQuotaReset(RESET_AT)).toBe("00:00 ngày 12/12");
    },
  );

  it("returns null for a value that is not a date", () => {
    expect(formatQuotaReset("x")).toBeNull();
  });
});

describe("quotaExceededMessage", () => {
  it("says the limit and when to ask again", () => {
    expect(quotaExceededMessage({ limit: 30, resetAt: RESET_AT })).toBe(
      "Bạn đã dùng hết 30 câu hỏi của hôm nay. Bạn có thể hỏi tiếp từ 00:00 ngày 12/12 (giờ Việt Nam).",
    );
  });

  it("leaves the number out when the limit is missing", () => {
    expect(quotaExceededMessage({ resetAt: RESET_AT })).toBe(
      "Bạn đã dùng hết câu hỏi của hôm nay. Bạn có thể hỏi tiếp từ 00:00 ngày 12/12 (giờ Việt Nam).",
    );
  });

  it("falls back when the reset time is missing or invalid", () => {
    expect(DAILY_QUOTA_FALLBACK).toBe(
      "Bạn đã dùng hết lượt hỏi của hôm nay. Hãy quay lại vào ngày mai.",
    );
    expect(quotaExceededMessage()).toBe(DAILY_QUOTA_FALLBACK);
    expect(quotaExceededMessage({})).toBe(DAILY_QUOTA_FALLBACK);
    expect(quotaExceededMessage({ limit: 30, resetAt: "x" })).toBe(DAILY_QUOTA_FALLBACK);
  });
});
