import { describe, expect, it } from "vitest";
import type { AssignmentOutcome } from "@/interface/outcome.interface";
import { isOutcomeCode, mergeSuggestedOutcomes } from "./outcomes";

const mine: AssignmentOutcome = {
  code: "CĐR1".normalize("NFD"),
  description: "Mô tả của giảng viên",
  courseOutcomeCodes: ["L.O.1"],
};

describe("mergeSuggestedOutcomes", () => {
  it("adds only the missing codes and keeps what is there", () => {
    const merged = mergeSuggestedOutcomes(
      [mine],
      [
        { code: "CĐR1".normalize("NFC"), description: "Mô tả trong đề" },
        { code: "CĐR2", description: "Dùng mảng" },
        { code: "CĐR2", description: "Lặp lại trong đề" },
      ],
    );
    expect(merged).toEqual([
      mine,
      { code: "CĐR2", description: "Dùng mảng", courseOutcomeCodes: [] },
    ]);
    expect(merged[0]).toBe(mine);
  });

  it("changes nothing without suggestions", () => {
    expect(mergeSuggestedOutcomes([mine], [])).toEqual([mine]);
  });
});

describe("isOutcomeCode (H1)", () => {
  it.each([
    ["L.O.1", true],
    ["CĐR1", true],
    ["CĐR1".normalize("NFD"), true], // sent as NFC
    ["a".repeat(20), true],
    ["a".repeat(21), false],
    ["CĐR 1", false],
    ["", false],
  ])("%s → %s", (code, expected) => {
    expect(isOutcomeCode(code)).toBe(expected);
  });
});
