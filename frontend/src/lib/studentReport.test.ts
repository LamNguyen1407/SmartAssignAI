import { describe, expect, it } from "vitest";
import type { StudentEvidence } from "@/interface/assessment.interface";
import { citationsByFile, criterionScoreText, evidenceText } from "./studentReport";

describe("evidenceText", () => {
  it.each<[StudentEvidence, string]>([
    [{ kind: "test_group", name: "Nhóm test ẩn", passed: 3, total: 4 }, "Nhóm test ẩn: 3/4 test đạt"],
    [
      { kind: "static_rule", rule: "cppcheck_no_errors", ok: true, detail: "0 lỗi mức error" },
      "cppcheck không báo lỗi mức error: đạt — 0 lỗi mức error",
    ],
    [
      { kind: "static_rule", rule: "max_cyclomatic", ok: false, detail: "" },
      "Độ phức tạp vòng của mọi hàm trong giới hạn: không đạt",
    ],
    [
      { kind: "static_rule", rule: "sanitizer_clean", ok: null, detail: "" },
      "Không lỗi bộ nhớ khi chạy test: chưa đủ dữ liệu",
    ],
    [{ kind: "code", file: "charging.cpp", line: 3 }, "charging.cpp:3"],
  ])("describes %o", (evidence, text) => {
    expect(evidenceText(evidence)).toBe(text);
  });
});

describe("criterionScoreText", () => {
  it("does not turn a missing score into 0%", () => {
    expect(criterionScoreText(null)).toBe("Chưa đủ bằng chứng");
    expect(criterionScoreText(0)).toBe("0%");
    expect(criterionScoreText(1)).toBe("100%");
  });
});

describe("citationsByFile", () => {
  it("lists each cited line once, in order, per file", () => {
    expect(
      citationsByFile([
        { kind: "code", file: "a.cpp", line: 12 },
        { kind: "code", file: "a.cpp", line: 3 },
        { kind: "test_group", name: "public-io", passed: 1, total: 1 },
        { kind: "code", file: "b.h", line: 1 },
        { kind: "code", file: "a.cpp", line: 12 },
      ]),
    ).toEqual({ "a.cpp": [3, 12], "b.h": [1] });
  });
});
