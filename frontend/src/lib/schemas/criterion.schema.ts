import { z } from "zod";
import type { CriterionInput, CriterionView, StaticRule } from "@/interface/criterion.interface";

export const RULE_KINDS = [
  "sanitizer_clean",
  "cppcheck_no_errors",
  "max_cyclomatic",
] as const satisfies readonly StaticRule["kind"][];

const splitSections = (text: string) => [
  ...new Set(
    text
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

// In code points, as the server counts.
const atMost = (max: number) => (text: string) => Array.from(text).length <= max;

const WEIGHT_ERROR = "Trọng số lớn hơn 0, tối đa 100";
const THRESHOLD_ERROR = "Ngưỡng từ 0 đến 1";

// The shape is loose on what belongs to one kind of evidence only; superRefine checks
// the parts of the chosen kind, so hidden fields never block the form.
export const criterionFormSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{1,20}$/, "Mã dài 1–20 ký tự, chỉ gồm chữ không dấu, số và . _ -"),
    title: z
      .string()
      .trim()
      .min(1, "Nhập tên tiêu chí")
      .refine(atMost(200), "Tên dài tối đa 200 ký tự"),
    description: z.string().trim().refine(atMost(2000), "Mô tả dài tối đa 2.000 ký tự"),
    evidence: z.enum(["tests", "static", "review"]),
    levels: z.tuple([z.string().trim(), z.string().trim(), z.string().trim(), z.string().trim()]),
    outcomeCodes: z
      .array(z.string())
      .min(1, "Chọn ít nhất một chuẩn đầu ra")
      .max(30, "Chọn tối đa 30 chuẩn đầu ra"),
    groups: z.array(z.string()),
    rules: z.array(z.enum(RULE_KINDS)),
    maxCyclomatic: z.number().nullable(),
    specSections: z
      .string()
      .refine(
        (text) => splitSections(text).every((s) => /^\d+(\.\d+)*$/.test(s)),
        "Ghi số mục cách nhau bằng dấu phẩy, ví dụ 3.2, 4",
      )
      .refine((text) => splitSections(text).length <= 20, "Tối đa 20 mục")
      .transform(splitSections),
    // A cleared InputNumber gives null, hence the message for the type too.
    weight: z.number(WEIGHT_ERROR).gt(0, WEIGHT_ERROR).max(100, WEIGHT_ERROR),
    threshold: z.number(THRESHOLD_ERROR).min(0, THRESHOLD_ERROR).max(1, THRESHOLD_ERROR),
  })
  .superRefine((values, ctx) => {
    const fail = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    if (values.evidence === "tests" && values.groups.length === 0) {
      fail(["groups"], "Chọn ít nhất một nhóm test");
    }
    if (values.evidence === "static") {
      const max = values.maxCyclomatic;
      if (values.rules.length === 0) fail(["rules"], "Chọn ít nhất một luật");
      if (
        values.rules.includes("max_cyclomatic") &&
        (max === null || !Number.isInteger(max) || max < 1 || max > 100)
      ) {
        fail(["maxCyclomatic"], "Giới hạn là số nguyên từ 1 đến 100");
      }
    }
    if (values.evidence === "review") {
      values.levels.forEach((level, i) => {
        if (level.length < 1 || !atMost(300)(level)) {
          fail(["levels", i], "Mỗi mức dài 1–300 ký tự");
        }
      });
    }
  });

export type CriterionFormValues = z.input<typeof criterionFormSchema>;

function toRule(kind: StaticRule["kind"], max: number | null): StaticRule {
  if (kind !== "max_cyclomatic") return { kind };
  if (max === null) throw new Error("max_cyclomatic without a limit passed the schema");
  return { kind, max };
}

export function toCriterionInput(values: z.infer<typeof criterionFormSchema>): CriterionInput {
  const { evidence, levels, groups, rules, maxCyclomatic, ...common } = values;
  switch (evidence) {
    case "tests":
      return { ...common, evidence, levels: [], config: { groups } };
    case "static":
      return {
        ...common,
        evidence,
        levels: [],
        config: {
          rules: RULE_KINDS.filter((k) => rules.includes(k)).map((k) => toRule(k, maxCyclomatic)),
        },
      };
    case "review":
      return { ...common, evidence, levels, config: {} };
  }
}

// null: a new criterion.
export function toCriterionForm(criterion: CriterionView | null): CriterionFormValues {
  const [a = "", b = "", c = "", d = ""] = criterion?.levels ?? [];
  const rules = criterion?.evidence === "static" ? criterion.config.rules : [];
  const limit = rules.find((r) => r.kind === "max_cyclomatic");
  return {
    code: criterion?.code ?? "",
    title: criterion?.title ?? "",
    description: criterion?.description ?? "",
    evidence: criterion?.evidence ?? "tests",
    levels: [a, b, c, d],
    outcomeCodes: criterion?.outcomeCodes ?? [],
    groups: criterion?.evidence === "tests" ? criterion.config.groups : [],
    rules: rules.map((r) => r.kind),
    maxCyclomatic: limit?.max ?? 10,
    specSections: (criterion?.specSections ?? []).join(", "),
    weight: criterion?.weight ?? 1,
    threshold: criterion?.threshold ?? 0.5,
  };
}
