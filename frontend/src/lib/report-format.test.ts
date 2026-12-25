import { describe, expect, it } from "vitest";
import type { BridgeReportView, ImprovementDraftView } from "@/interface/report.interface";
import { readJsonFixture } from "@/test/fixtures";
import { DISTRIBUTION_LABELS, draftStatusLabel, formatCount, toBridgeRows } from "./report-format";

const bridge = readJsonFixture<BridgeReportView>("report-bridge.json");
const draft = readJsonFixture<ImprovementDraftView>("improvement-draft.json");

describe("toBridgeRows", () => {
  it("toBridgeRows appends unmapped only when non-empty", () => {
    const rows = toBridgeRows(bridge);
    expect(rows.map((r) => r.key)).toEqual(["3.2", "unmapped"]);
    expect(rows[0]).toMatchObject(bridge.rows[0]);
    expect(rows[1]).toEqual({
      key: "unmapped",
      section: "—",
      title: "Không gắn được mục",
      questionCount: 1,
      escalationCount: 0,
      wrongFeedbackRate: null,
      criteria: [],
    });
    const none = { questionCount: 0, escalationCount: 0 };
    expect(toBridgeRows({ ...bridge, unmapped: none }).map((r) => r.key)).toEqual(["3.2"]);
  });

  it("keeps escalations that have no section, even without a question", () => {
    const rows = toBridgeRows({ ...bridge, unmapped: { questionCount: 0, escalationCount: 2 } });
    expect(rows.at(-1)).toMatchObject({ key: "unmapped", escalationCount: 2 });
  });
});

describe("formatCount", () => {
  it.each([
    [6, "6"],
    [0, "0"],
    [null, "dưới 5 sinh viên"],
  ])("formatCount explains a hidden count: %s → %s", (count, text) => {
    expect(formatCount(count)).toBe(text);
  });
});

describe("draftStatusLabel", () => {
  it.each([
    ["ai_draft", "Nháp do AI tạo — giảng viên kiểm tra trước khi dùng"],
    ["edited", "AI tạo, giảng viên đã sửa"],
  ] as const)("always names the AI: %s", (status, label) => {
    expect(draftStatusLabel({ ...draft, status })).toBe(label);
  });
});

it("names the five ranges of a distribution", () => {
  expect(DISTRIBUTION_LABELS).toEqual(["0–20%", "20–40%", "40–60%", "60–80%", "80–100%"]);
});
