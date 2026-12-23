import { AxiosError, AxiosHeaders } from "axios";
import { describe, expect, it } from "vitest";
import { API_ERROR_MESSAGES, ApiError, getErrorMessage } from "./api-error";

function axiosError(status: number, data: unknown): AxiosError {
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "",
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

// K8 (13 codes), K6 error codes (4), K11 (1), K9 extra codes (2), plus the client-side one.
const ALL_CODES = [
  "assignment_exists",
  "spec_not_confirmed",
  "spec_not_ready",
  "spec_is_current",
  "spec_not_retryable",
  "unsupported_format",
  "ai_unavailable",
  "session_read_only",
  "assignment_unavailable",
  "session_busy",
  "upstream_unavailable",
  "upstream_rejected",
  "llm_consent_required",
  "spec_not_found",
  "provider_unavailable",
  "deadline_exceeded",
  "internal_error",
  "retrieval_unavailable",
  "upstream_timeout",
  "upstream_incomplete",
  "network_error",
];

describe("getErrorMessage", () => {
  it("maps an AxiosError code to its Vietnamese sentence", () => {
    const msg = getErrorMessage(axiosError(409, { statusCode: 409, code: "spec_not_ready", message: "RAW" }));
    expect(msg).toBe(API_ERROR_MESSAGES.spec_not_ready);
  });

  it("falls back to the HTTP status without a code", () => {
    expect(getErrorMessage(axiosError(413, { statusCode: 413, message: "RAW" }))).toBe(
      "Tệp quá lớn (tối đa 10 MB)",
    );
    expect(getErrorMessage(axiosError(404, {}))).toBe("Không tìm thấy");
    expect(getErrorMessage(axiosError(503, {}))).toBe("Hệ thống đang bận, vui lòng thử lại");
  });

  it("returns a generic sentence for unknown errors", () => {
    const msg = getErrorMessage(new Error("SECRET internal detail"));
    expect(msg).not.toBe("");
    expect(msg).not.toContain("SECRET");
  });

  it("never returns the raw server message", () => {
    expect(getErrorMessage(axiosError(400, { message: ["SECRET raw detail"] }))).not.toContain("SECRET");
    expect(getErrorMessage(axiosError(409, { code: "nope_unknown", message: "SECRET" }))).not.toContain("SECRET");
  });

  it("has the two session sentences from the plan", () => {
    expect(API_ERROR_MESSAGES.session_busy).toBe(
      "Câu hỏi trước trong phiên này chưa trả lời xong; đợi xong rồi hỏi tiếp.",
    );
    expect(API_ERROR_MESSAGES.spec_not_retryable).toBe(
      "Lỗi này do chính tệp đề; hãy sửa tệp rồi tải phiên bản mới.",
    );
  });

  it("explains that retrieval is unavailable", () => {
    expect(getErrorMessage(new ApiError(0, "retrieval_unavailable"))).toBe(
      "Chưa tìm được đoạn đề liên quan lúc này; vui lòng thử lại sau ít phút.",
    );
  });

  it.each(ALL_CODES)("has a message for code %s", (code) => {
    expect(API_ERROR_MESSAGES).toHaveProperty(code);
    const msg = getErrorMessage(new ApiError(409, code));
    expect(msg).not.toBe("");
    expect(msg).not.toContain(code);
  });

  it("ApiError keeps the options object", () => {
    const e = new ApiError(409, "x", { message: "m" });
    expect(e.status).toBe(409);
    expect(e.code).toBe("x");
    expect(e.message).toBe("m");
    expect(() => new ApiError(500)).not.toThrow();
  });
});
