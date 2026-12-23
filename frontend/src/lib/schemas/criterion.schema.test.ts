import { describe, expect, it } from "vitest";
import type { CriterionView } from "@/interface/criterion.interface";
import {
  criterionFormSchema,
  toCriterionForm,
  toCriterionInput,
  type CriterionFormValues,
} from "./criterion.schema";

const review: CriterionFormValues = {
  ...toCriterionForm(null),
  code: "R1",
  title: "Phân rã hàm",
  evidence: "review",
  levels: ["Không tách", "Có tách", "Hợp lý", "Tốt"],
  outcomeCodes: ["CĐR1"],
};
const tests: CriterionFormValues = { ...review, evidence: "tests", groups: ["g1"] };
const staticRules: CriterionFormValues = {
  ...review,
  evidence: "static",
  rules: ["max_cyclomatic", "cppcheck_no_errors"],
  maxCyclomatic: 10,
};

// What antd's InputNumber gives once it was cleared.
const cleared = null as unknown as number;

function errorFields(values: CriterionFormValues) {
  const result = criterionFormSchema.safeParse(values);
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("criterionFormSchema", () => {
  it.each([
    ["review", review],
    ["tests", tests],
    ["static", staticRules],
  ])("accepts a complete %s criterion", (_, values) => {
    expect(errorFields(values)).toEqual([]);
  });

  it.each<[string, CriterionFormValues, string]>([
    ["a missing level", { ...review, levels: ["a", "b", " ", "d"] }, "levels.2"],
    ["a level that is too long", { ...review, levels: ["a".repeat(301), "b", "c", "d"] }, "levels.0"],
    ["no test group", { ...tests, groups: [] }, "groups"],
    ["no static rule", { ...staticRules, rules: [] }, "rules"],
    ["a complexity limit of 0", { ...staticRules, maxCyclomatic: 0 }, "maxCyclomatic"],
    ["a complexity limit of 101", { ...staticRules, maxCyclomatic: 101 }, "maxCyclomatic"],
    ["an empty complexity limit", { ...staticRules, maxCyclomatic: null }, "maxCyclomatic"],
    ["no outcome", { ...review, outcomeCodes: [] }, "outcomeCodes"],
    ["a code with a space", { ...review, code: "R 1" }, "code"],
    ["an empty title", { ...review, title: "  " }, "title"],
    ["a weight of 0", { ...review, weight: 0 }, "weight"],
    ["an empty weight", { ...review, weight: cleared }, "weight"],
    ["a threshold above 1", { ...review, threshold: 1.1 }, "threshold"],
    ["a wrong section", { ...review, specSections: "3.2, a" }, "specSections"],
  ])("refuses %s", (_, values, field) => {
    expect(errorFields(values)).toEqual([field]);
  });

  // The server counts code points too.
  it("counts an emoji as one character", () => {
    const text = (length: number) => "😀".repeat(length);
    const values = (extra: number): CriterionFormValues => ({
      ...review,
      title: text(200 + extra),
      description: text(2000 + extra),
      levels: [text(300 + extra), "b", "c", "d"],
    });
    expect(errorFields(values(0))).toEqual([]);
    expect(errorFields({ ...values(0), title: text(201) })).toEqual(["title"]);
    expect(errorFields({ ...values(0), description: text(2001) })).toEqual(["description"]);
    expect(errorFields({ ...values(0), levels: values(1).levels })).toEqual(["levels.0"]);
  });

  it("ignores what belongs to the other kinds", () => {
    expect(errorFields({ ...tests, levels: ["", "", "", ""], maxCyclomatic: null })).toEqual([]);
    expect(errorFields({ ...staticRules, rules: ["sanitizer_clean"], maxCyclomatic: null })).toEqual([]);
  });

  it("reads the sections of the spec", () => {
    expect(criterionFormSchema.parse({ ...review, specSections: "3.2, 4" }).specSections).toEqual([
      "3.2",
      "4",
    ]);
    expect(criterionFormSchema.parse({ ...review, specSections: "" }).specSections).toEqual([]);
  });
});

describe("toCriterionInput", () => {
  const send = (values: CriterionFormValues) => toCriterionInput(criterionFormSchema.parse(values));

  it("sends the rules of a static criterion and no level", () => {
    expect(send(staticRules)).toMatchObject({
      config: { rules: [{ kind: "cppcheck_no_errors" }, { kind: "max_cyclomatic", max: 10 }] },
      levels: [],
    });
  });

  it("sends the groups of a tests criterion and no level", () => {
    expect(send(tests)).toMatchObject({ config: { groups: ["g1"] }, levels: [] });
  });

  it("sends the levels of a review criterion and an empty config", () => {
    expect(send(review)).toEqual({
      code: "R1",
      title: "Phân rã hàm",
      description: "",
      evidence: "review",
      levels: review.levels,
      outcomeCodes: ["CĐR1"],
      config: {},
      specSections: [],
      weight: 1,
      threshold: 0.5,
    });
  });

  it("gives back a saved criterion unchanged", () => {
    const input = send({ ...staticRules, specSections: "3.2, 4", description: "Mô tả" });
    const saved: CriterionView = {
      ...input,
      id: "k1",
      assignmentId: "a1",
      revision: 2,
      createdAt: "",
      updatedAt: "",
    };
    expect(send(toCriterionForm(saved))).toEqual(input);
  });
});
