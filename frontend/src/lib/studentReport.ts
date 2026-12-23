import { STATIC_RULE_LABELS } from "@/const/assessment-labels";
import type { StudentEvidence } from "@/interface/assessment.interface";
import { formatAttainment } from "./assessment";

function ruleResultText(ok: boolean | null): string {
  if (ok === null) return "chưa đủ dữ liệu";
  return ok ? "đạt" : "không đạt";
}

export function evidenceText(e: StudentEvidence): string {
  switch (e.kind) {
    case "test_group":
      return `${e.name}: ${e.passed}/${e.total} test đạt`;
    case "static_rule": {
      const text = `${STATIC_RULE_LABELS[e.rule] ?? e.rule}: ${ruleResultText(e.ok)}`;
      return e.detail ? `${text} — ${e.detail}` : text;
    }
    case "code":
      return `${e.file}:${e.line}`;
  }
}

export const criterionScoreText = (score: number | null): string => formatAttainment(score);

// The cited lines of one criterion, per file.
export function citationsByFile(evidence: StudentEvidence[]): Record<string, number[]> {
  const byFile: Record<string, number[]> = {};
  for (const e of evidence) {
    if (e.kind !== "code") continue;
    const lines = (byFile[e.file] ??= []);
    if (!lines.includes(e.line)) lines.push(e.line);
  }
  for (const lines of Object.values(byFile)) lines.sort((a, b) => a - b);
  return byFile;
}
