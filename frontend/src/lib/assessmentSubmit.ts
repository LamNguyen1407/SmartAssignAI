import { getErrorCode } from "./api-error";
import { submitErrorMessage } from "./self-check-files";

export const RECEIVED_MESSAGE = "Đã nhận bài. Báo cáo hiện khi giảng viên công bố.";

export interface SubmitOutcome {
  kind: "created" | "reused" | "need_consent" | "error";
  message: string;
}

export function submitOutcome(result: { reused: boolean } | { error: unknown }): SubmitOutcome {
  // Not `"error" in result`: a submission view has an `error` field too.
  if (!("reused" in result)) {
    return {
      kind: getErrorCode(result.error) === "llm_consent_required" ? "need_consent" : "error",
      message: submitErrorMessage(result.error),
    };
  }
  return result.reused
    ? {
        kind: "reused",
        message: "Bài này giống lần nộp trước nên hệ thống dùng lại kết quả cũ.",
      }
    : { kind: "created", message: RECEIVED_MESSAGE };
}
