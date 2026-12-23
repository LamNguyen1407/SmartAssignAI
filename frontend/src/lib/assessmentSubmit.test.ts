import { describe, expect, it } from "vitest";
import { axiosError } from "@/test/axios-error";
import { ApiError } from "./api-error";
import { submitOutcome } from "./assessmentSubmit";

describe("submitOutcome", () => {
  it("tells a new submission from a reused one", () => {
    expect(submitOutcome({ reused: false })).toEqual({
      kind: "created",
      message: "Đã nhận bài. Báo cáo hiện khi giảng viên công bố.",
    });
    expect(submitOutcome({ reused: true })).toEqual({
      kind: "reused",
      message: "Bài này giống lần nộp trước nên hệ thống dùng lại kết quả cũ.",
    });
  });

  it.each([
    ["ApiError", new ApiError(409, "llm_consent_required")],
    ["AxiosError", axiosError(409, { statusCode: 409, code: "llm_consent_required" })],
  ])("asks for the consent again when it is missing (%s)", (_, error) => {
    expect(submitOutcome({ error }).kind).toBe("need_consent");
  });

  it.each(["assessment_not_ready", "assessment_in_progress", "assessment_limit_reached"])(
    "explains %s without the code",
    (code) => {
      const outcome = submitOutcome({ error: axiosError(409, { statusCode: 409, code }) });
      expect(outcome.kind).toBe("error");
      expect(outcome.message).not.toBe("");
      expect(outcome.message).not.toMatch(/_|HTTP/);
      expect(outcome.message).not.toBe(submitOutcome({ error: new Error("x") }).message);
    },
  );

  it("names the file limit on a 413", () => {
    expect(submitOutcome({ error: axiosError(413, { statusCode: 413 }) })).toEqual({
      kind: "error",
      message: "Mỗi tệp tối đa 256 KB.",
    });
  });
});
