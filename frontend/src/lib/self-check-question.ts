import {
  BUILD_STATUS_LABELS,
  FINDING_LABELS,
  VERDICT_LABELS,
  violationText,
} from "@/const/self-check-labels";
import type {
  BuildResult,
  CaseResult,
  MemoryFinding,
  RuleViolation,
} from "@/interface/submission.interface";

// A question holds at most four excerpts, so it stays under the 2,000 code
// points the chat accepts.
const EXCERPT_MAX = 400;
const ENDING = "Phần nào của đề nói về yêu cầu này?";

function clip(text: string): string {
  const points = Array.from(text);
  return points.length <= EXCERPT_MAX ? text : `${points.slice(0, EXCERPT_MAX).join("")}…`;
}

function side(text: string | null): string {
  return text === null ? "(hết dữ liệu)" : `"${clip(text)}"`;
}

export function questionForViolation(v: RuleViolation): string {
  return `Bài của tôi vi phạm quy định: ${clip(violationText(v))}. ${ENDING}`;
}

export function questionForCompile(build: BuildResult): string {
  const errorLine = build.log.split("\n").find((line) => line.includes("error:"));
  const reason = errorLine ? clip(errorLine.trim()) : BUILD_STATUS_LABELS[build.status];
  return `Bài của tôi không biên dịch được: ${reason}. ${ENDING}`;
}

function caseDetail(c: CaseResult): string {
  if (c.diff) {
    return ` Ở dòng ${c.diff.line}, test mong đợi ${side(c.diff.expected)} nhưng nhận được ${side(c.diff.actual)}.`;
  }
  if (c.exitCode !== null && c.exitCode !== c.expectedExitCode) {
    return ` Bài trả mã thoát ${c.exitCode}, test mong đợi ${c.expectedExitCode}.`;
  }
  return "";
}

export function questionForCase(groupName: string, c: CaseResult): string {
  const test = `test "${clip(c.name)}" của nhóm "${clip(groupName)}"`;
  return `Bài của tôi không đạt ${test}: ${VERDICT_LABELS[c.verdict]}.${caseDetail(c)} ${ENDING}`;
}

export function questionForFinding(f: MemoryFinding): string {
  return `Khi chạy test "${clip(f.case)}", bài của tôi có lỗi bộ nhớ: ${FINDING_LABELS[f.code]}. ${ENDING}`;
}
