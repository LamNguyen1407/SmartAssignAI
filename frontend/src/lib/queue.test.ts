import { describe, expect, it } from "vitest";
import type { SubmissionListItem } from "@/interface/submission.interface";
import { readJsonFixture } from "@/test/fixtures";
import { queueRefetchInterval, toQueueRow } from "./queue";

const [item] = readJsonFixture<SubmissionListItem[]>("submission-list-assessment.json");

describe("queueRefetchInterval", () => {
  it("polls while a submission is being graded", () => {
    expect(queueRefetchInterval([item, { ...item, status: "running" }])).toBe(5000);
    expect(queueRefetchInterval([{ ...item, status: "queued" }, item])).toBe(5000);
  });

  it("stops once every submission is done or failed", () => {
    expect(queueRefetchInterval([item, { ...item, status: "failed" }])).toBe(false);
    expect(queueRefetchInterval([])).toBe(false);
    expect(queueRefetchInterval(undefined)).toBe(false);
  });
});

describe("toQueueRow", () => {
  it("reads F-M5-7", () => {
    expect(toQueueRow(item)).toMatchObject({
      id: item.id,
      name: "Sinh Viên Mẫu",
      source: "Sinh viên",
      isLatest: true,
      grading: "Xong",
      problem: null,
      review: "Bản nháp",
      assessmentId: "65f0c0ffee000000002a0005",
    });
    expect(toQueueRow(item).outcomes[0]).toEqual({ code: "CĐR1", text: "83%", met: true });
  });

  it.each([
    [{ status: "queued", stage: "queued" }, "Đang chờ"],
    [{ status: "running", stage: "static" }, "Phân tích tĩnh"],
    [{ status: "queued", stage: "review" }, "Đọc code"],
    [{ status: "running", stage: "aggregate" }, "Tổng hợp"],
    [{ status: "running", stage: "something_new" }, "Đang chấm"],
  ] as const)("%j → %s", (change, expected) => {
    const pending = { ...item, ...change, assessmentId: null, assessmentStatus: null };
    expect(toQueueRow({ ...pending, outcomeSummary: null })).toMatchObject({
      grading: expected,
      review: null,
      outcomes: [],
    });
  });

  it("says what to do about a failed submission without the code", () => {
    const failed = { ...item, status: "failed" as const, assessmentStatus: null };
    const row = toQueueRow({ ...failed, errorCode: "sandbox_crashed" });
    expect(row.grading).toBe("Chấm lỗi");
    expect(row.problem).toContain("nộp lại");
    expect(row.problem).not.toContain("sandbox_crashed");
    expect(toQueueRow({ ...failed, errorCode: "invalid_starter" }).problem).toContain(
      "bộ khởi đầu",
    );
  });

  it("does not turn missing evidence into 0%", () => {
    const row = toQueueRow({
      ...item,
      source: "bulk",
      outcomeSummary: [{ code: "CĐR1", attainment: null, met: null }],
    });
    expect(row.source).toBe("Cả lớp");
    expect(row.outcomes[0]).toEqual({ code: "CĐR1", text: "Chưa đủ bằng chứng", met: null });
  });
});
