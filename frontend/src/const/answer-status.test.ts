import { describe, expect, it } from "vitest";
import { ANSWER_STATUS_LABELS, CITATION_GRANULARITY_NOTE } from "./answer-status";

// K6: the six values of `status`.
const STATUSES = [
  "answered",
  "general",
  "not_in_spec",
  "declined_code",
  "out_of_scope",
  "low_confidence",
] as const;

describe("ANSWER_STATUS_LABELS", () => {
  it("has a key for every K6 status", () => {
    expect(Object.keys(ANSWER_STATUS_LABELS).sort()).toEqual([...STATUSES].sort());
  });

  it("answered has no extra label, the others do", () => {
    expect(ANSWER_STATUS_LABELS.answered).toBeNull();
    for (const s of STATUSES.filter((x) => x !== "answered")) {
      expect(ANSWER_STATUS_LABELS[s]).toEqual(expect.any(String));
    }
  });

  it("general says it is not from the spec", () => {
    expect(ANSWER_STATUS_LABELS.general).toContain("không lấy từ đề");
  });

  it("states the citation granularity per format", () => {
    expect(CITATION_GRANULARITY_NOTE).toBe(
      "PDF trích tới trang; DOCX, MD, TXT trích tới mục; tài liệu không có tiêu đề trích tới đoạn.",
    );
  });
});
