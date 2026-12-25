import { describe, expect, it } from "vitest";
import type { AssessmentView } from "@/interface/assessment.interface";
import { submissionKeys } from "@/services/submission.keys";
import { readJsonFixture } from "@/test/fixtures";
import {
  assessmentStatusLabel,
  formatAttainment,
  isPending,
  reviewProblemText,
  reviewReasonText,
} from "./assessment";

describe("formatAttainment", () => {
  it.each([
    [null, "Chưa đủ bằng chứng"],
    [0, "0%"],
    [0.8, "80%"],
    [2 / 3, "66%"],
    [1, "100%"],
    [25 / 42, "59%"],
    [0.29, "29%"],
    [0.57, "57%"],
    [0.58, "58%"],
    [0.5999999999999999, "60%"], // V11 of the aggregation cases: meets 0.6
  ])("%s → %s", (value, expected) => {
    expect(formatAttainment(value)).toBe(expected);
  });

  // The printed numbers must agree with "Đạt" and "Chưa đạt" beside them.
  it("prints at least the threshold exactly when the value passes", () => {
    const printed = (value: number) => parseInt(formatAttainment(value), 10);
    const wrong: string[] = [];
    for (let percent = 0; percent <= 100; percent++) {
      const threshold = percent / 100;
      for (let total = 1; total <= 60; total++) {
        for (let passed = 0; passed <= total; passed++) {
          const value = passed / total;
          const passes = value >= threshold - 1e-9; // EPSILON of the grading
          if (printed(value) >= printed(threshold) !== passes) {
            wrong.push(`${passed}/${total} at ${threshold}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("isPending", () => {
  it.each([
    ["queued", true],
    ["running", true],
    ["done", false],
    ["failed", false],
  ])("%s → %s", (status, expected) => {
    expect(isPending(status)).toBe(expected);
  });
});

describe("labels", () => {
  it.each([
    ["draft", "Bản nháp"],
    ["reviewed", "Đã duyệt"],
    ["released", "Đã công bố"],
    ["pending", "Đã nhận"],
  ] as const)("status %s → %s", (status, expected) => {
    expect(assessmentStatusLabel(status)).toBe(expected);
  });

  it.each([
    ["not_allowed", "Bài này không được phép gửi cho mô hình ngôn ngữ"],
    ["disabled", "Bước đọc code đang tắt"],
    ["no_targets", "Không có tiêu chí nào cần đọc code"],
    ["invalid_output", "Mô hình trả kết quả sai định dạng"],
    ["provider_unavailable", "Nhà cung cấp mô hình không phản hồi"],
    ["interrupted", "Tiến trình chấm bị ngắt nhiều lần"],
    ["something_new", "Không rõ lý do"],
    ["toString", "Không rõ lý do"],
    [null, "Không rõ lý do"],
  ])("reason %s → %s", (reason, expected) => {
    expect(reviewReasonText(reason)).toBe(expected);
  });
});

describe("reviewProblemText", () => {
  const { review } = readJsonFixture<AssessmentView>("assessment-view-draft.json");

  it.each([
    ["done", null, null],
    ["failed", "internal_error", "AI gặp lỗi khi đọc code; các phần chấm tự động khác vẫn đầy đủ."],
    ["skipped", "disabled", "Mô hình không đọc bài này: Bước đọc code đang tắt."],
    ["failed", "something_new", "Mô hình không đọc được bài này: Không rõ lý do."],
    ["skipped", null, "Mô hình không đọc bài này: Không rõ lý do."],
  ] as const)("%s, %s → %s", (status, reason, expected) => {
    expect(reviewProblemText({ ...review, status, reason })).toBe(expected);
  });
});

it("reviewProblemText says that every line was empty or hidden", () => {
  const { review } = readJsonFixture<AssessmentView>("assessment-view-draft.json");
  const skipped = { ...review, status: "skipped", reason: null, linesTotal: 12 } as const;
  expect(reviewProblemText({ ...skipped, linesSent: 0 })).toBe(
    "AI không đọc code: mọi dòng đều trống hoặc bị che vì có thể chứa danh tính.",
  );
  // Blank lines count as sent; the rest was hidden.
  expect(reviewProblemText({ ...skipped, linesSent: 1 })).toContain("trống hoặc bị che");
  expect(reviewProblemText({ ...skipped, linesSent: 12 })).toBe(
    "AI không đọc code: mọi dòng đều trống.",
  );
  expect(reviewProblemText({ ...skipped, linesSent: null })).toContain("Không rõ lý do");
});

describe("reviewProblemText without code in the prompt", () => {
  const { review } = readJsonFixture<AssessmentView>("assessment-view-draft.json");
  const skipped = { ...review, status: "skipped", reason: "no_room_for_code" } as const;

  it("blames the criteria when the code was counted", () => {
    expect(reviewProblemText({ ...skipped, linesSent: 0, linesTotal: 194 })).toBe(
      "AI không đọc code: phần mô tả tiêu chí đã chiếm hết giới hạn của prompt.",
    );
  });

  it("blames the size of the files when none was read", () => {
    expect(reviewProblemText({ ...skipped, linesSent: null, linesTotal: null })).toBe(
      "AI không đọc code: mọi tệp nộp đều quá lớn.",
    );
  });
});

// One URL answers differently for the two roles (D57).
describe("submissionKeys of assessments", () => {
  it("keeps lecturer and student data apart, under the list of the assignment", () => {
    const lecturer = submissionKeys.assessmentList("a1", {});
    const student = submissionKeys.myAssessments("a1");
    expect(lecturer).not.toEqual(student);
    const prefix = submissionKeys.list("a1");
    expect(lecturer.slice(0, prefix.length)).toEqual(prefix);
    expect(student.slice(0, prefix.length)).toEqual(prefix);
    expect(submissionKeys.file("lecturer", "s1", 0)).not.toEqual(
      submissionKeys.file("student", "s1", 0),
    );
  });
});

describe("F-M5-5", () => {
  it("fits AssessmentView", () => {
    const view = readJsonFixture<AssessmentView>("assessment-view-draft.json");
    expect(view.criteria[0].effectiveScore).toBeCloseTo(2 / 3);
    expect(view.evidence.tests.groups[1].cases[0].durationMs).toBeNull();
    expect(view.suggestions[0].hidden).toBe(false);
  });
});
