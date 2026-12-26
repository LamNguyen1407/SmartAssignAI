import { AxiosError, AxiosHeaders } from "axios";
import { describe, expect, it } from "vitest";
import { readJsonFixture } from "@/test/fixtures";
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

// K8 (13 codes), K6 error codes (4), K11 (1), K13 (2), K9 extra codes (2), K23 (10), plus the client-side ones (2).
const ALL_CODES = [
  "assignment_exists",
  "spec_not_confirmed",
  "spec_not_ready",
  "spec_is_current",
  "spec_deleting",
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
  "retrieval_unavailable_permanent",
  "upstream_timeout",
  "upstream_incomplete",
  "network_error",
  "daily_quota_exceeded",
  "ip_rate_limited",
  // K23 (M3)
  "message_not_found",
  "message_not_rateable",
  "message_not_escalatable",
  "notification_not_found",
  "escalation_not_found",
  "escalation_not_open",
  "faq_not_found",
  "faq_retired",
  "invalid_applies_from_version",
  "personal_data_found",
];

const IP_LIMIT_MESSAGE =
  "Có quá nhiều câu hỏi được gửi từ mạng của bạn trong một phút. Vui lòng đợi khoảng một phút rồi thử lại.";

describe("getErrorMessage", () => {
  it("maps an AxiosError code to its Vietnamese sentence", () => {
    const msg = getErrorMessage(axiosError(409, { statusCode: 409, code: "spec_not_ready", message: "RAW" }));
    expect(msg).toBe(API_ERROR_MESSAGES.spec_not_ready);
  });

  it("says that an escalation was already handled (K23)", () => {
    expect(
      getErrorMessage(axiosError(409, { statusCode: 409, code: "escalation_not_open", message: "RAW" })),
    ).toBe("Câu hỏi này đã được xử lý");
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

  it("explains a used-up daily quota without the server message", () => {
    const body = readJsonFixture<{ code: string; message: string; limit: number; resetAt: string }>(
      "quota-exceeded.json",
    );
    const msg = getErrorMessage(
      new ApiError(429, body.code, { details: { limit: body.limit, resetAt: body.resetAt } }),
    );
    expect(msg).toBe(
      "Bạn đã dùng hết 30 câu hỏi của hôm nay. Bạn có thể hỏi tiếp từ 00:00 ngày 12/12 (giờ Việt Nam).",
    );
    expect(msg).not.toContain(body.message);
  });

  it("falls back when the quota reset time is invalid", () => {
    expect(
      getErrorMessage(new ApiError(429, "daily_quota_exceeded", { details: { resetAt: "x" } })),
    ).toBe("Bạn đã dùng hết lượt hỏi của hôm nay. Hãy quay lại vào ngày mai.");
  });

  it("explains the per-IP limit, with or without a code", () => {
    const body = readJsonFixture<{ code: string; message: string }>("ip-rate-limited.json");
    const msg = getErrorMessage(new ApiError(429, body.code));
    expect(msg).toBe(IP_LIMIT_MESSAGE);
    expect(msg).not.toContain(body.message);
    expect(getErrorMessage(new ApiError(429))).toBe(IP_LIMIT_MESSAGE);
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

// C10 (M4).
const M4_CODES = [
  "invalid_compile_command",
  "invalid_submit_files",
  "invalid_rules",
  "invalid_zip",
  "invalid_test_group",
  "visibility_not_supported",
  "invalid_mode",
  "missing_files",
  "unexpected_file",
  "duplicate_file",
  "empty_file",
  "self_check_not_configured",
  "self_check_quota_exceeded",
  "starter_upload_conflict",
];

describe("getErrorMessage for the C10 codes", () => {
  it.each(M4_CODES)("has its own message for %s", (code) => {
    const msg = getErrorMessage(axiosError(400, { statusCode: 400, code, message: "RAW" }));
    expect(msg).toBe(API_ERROR_MESSAGES[code]);
    expect(msg).toBeTruthy();
    expect(msg).not.toBe(getErrorMessage(axiosError(400, {})));
  });

  it("names the self-check quota, not the chat question quota", () => {
    const msg = getErrorMessage(axiosError(429, { statusCode: 429, code: "self_check_quota_exceeded" }));
    expect(msg).toContain("lượt tự kiểm tra");
    expect(msg).not.toContain("câu hỏi");
  });

  it("names every accepted compile option (C7)", () => {
    for (const part of [
      "g++", "-o <tên>", "-std=c++NN", "-std=gnu++NN", "-O0 đến -O3", "-Os", "-Og", "-g", "-w",
      "-W…", "-pedantic", "-pthread", "-D…", "-I<thư mục tương đối, viết liền>", "-l…",
      "-fno-elide-constructors", "-fno-exceptions",
      "-fno-rtti", "-fpermissive",
    ]) {
      expect(API_ERROR_MESSAGES.invalid_compile_command).toContain(part);
    }
  });

  it("names the forms a lecturer is likely to try and the server refuses (C7)", () => {
    const text = API_ERROR_MESSAGES.invalid_compile_command;
    expect(text).toContain("tên không kèm thư mục"); // -o build/app
    expect(text).toContain("không dùng *"); // *.cpp
    expect(text).toContain("không có .."); // ../lib/x.cpp, -I../include
    expect(text).toContain("không có dấu \\");
    expect(text).toContain("không bắt đầu bằng /");
    expect(text).toContain("-W… (không có dấu phẩy)"); // -Wl,…
    expect(text).not.toContain("-O…"); // would allow -Ofast
  });

  it("tells whose starter kit is in use after a conflict", () => {
    const msg = getErrorMessage(axiosError(409, { statusCode: 409, code: "starter_upload_conflict" }));
    expect(msg).toContain("Người khác vừa tải lên");
    expect(msg).toContain("kiểm tra");
  });

  // The server uses one code for a wrong layout and for a limit exceeded (C6).
  it.each(["invalid_zip", "invalid_test_group"])("%s covers both causes", (code) => {
    expect(API_ERROR_MESSAGES[code]).toContain("vượt giới hạn");
    expect(API_ERROR_MESSAGES[code]).toContain("hướng dẫn về tệp zip");
  });
});

// H6 (M5).
const M5_CODES = [
  "duplicate_code",
  "unknown_course_outcome",
  "unknown_outcome",
  "unknown_test_group",
  "invalid_levels",
  "invalid_config",
  "too_many_criteria",
  "unknown_criterion",
  "unknown_suggestion",
  "invalid_score",
  "level_not_allowed",
  "zip_limits_exceeded",
  "no_student_folders",
  "outcome_in_use",
  "edit_conflict",
  "criterion_exists",
  "test_group_in_use",
  "assessment_not_ready",
  "assessment_in_progress",
  "assessment_limit_reached",
  "assessment_released",
  "assessment_not_released",
  "assessment_conflict",
  "assessment_not_reviewed",
  "bulk_not_releasable",
  "file_too_large",
];

describe("getErrorMessage for the H6 codes", () => {
  it.each(M5_CODES)("has its own message for %s", (code) => {
    const status = code === "file_too_large" ? 413 : 409;
    const msg = getErrorMessage(axiosError(status, { statusCode: status, code, message: "RAW" }));
    expect(msg).toBeTruthy();
    expect(msg).not.toBe(getErrorMessage(axiosError(status, {})));
    expect(msg).not.toContain(code);
    expect(msg).not.toContain("RAW");
  });

  it("gives every code a different sentence", () => {
    expect(new Set(M5_CODES.map((code) => API_ERROR_MESSAGES[code])).size).toBe(M5_CODES.length);
  });

  it("names the outcomes that are in use", () => {
    const body = { statusCode: 409, code: "outcome_in_use", message: "RAW" };
    expect(getErrorMessage(axiosError(409, { ...body, codes: ["L.O.2", "L.O.3"] }))).toContain(
      "L.O.2, L.O.3",
    );
    for (const codes of [undefined, [], "L.O.2", [1]]) {
      expect(getErrorMessage(axiosError(409, { ...body, codes }))).toBe(
        API_ERROR_MESSAGES.outcome_in_use,
      );
    }
  });

  it("hides the server text of an unknown code", () => {
    const msg = getErrorMessage(axiosError(409, { code: "weird", message: "raw server text" }));
    expect(msg).toBeTruthy();
    expect(msg).not.toContain("raw server text");
  });
});

// Error codes of the M6 contracts.
const M6_CODES = [
  "bridge_empty",
  "class_too_small",
  "role_not_supported",
  "auth_rate_limited",
  "user_rate_limited",
];

describe("getErrorMessage for the M6 codes", () => {
  it.each(M6_CODES)("has its own message for %s", (code) => {
    const status = code.endsWith("rate_limited") ? 429 : 409;
    const msg = getErrorMessage(new ApiError(status, code));
    expect(msg).toBe(API_ERROR_MESSAGES[code]);
    expect(msg).toBeTruthy();
    expect(msg).not.toBe(getErrorMessage(new ApiError(status)));
  });

  it("says why there is no draft", () => {
    expect(getErrorMessage(new ApiError(409, "bridge_empty"))).toBe("Chưa có số liệu để tạo nháp");
  });
});
