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

// GNU ld names the symbol on lines without "error:"; the only "error:" line of a
// link failure is collect2's exit status, which says nothing. The source that GCC quotes
// ("    5 | ...") may hold any of these words.
function compileCause(log: string): string | undefined {
  const lines = log.split("\n").filter((line) => !/^\s*\d*\s*\|/.test(line));
  const errors = lines.filter((line) => line.includes("error:"));
  const compilerError = errors.find((line) => !line.startsWith("collect2:"));
  if (compilerError) return compilerError.trim();
  const linkErrors = lines
    .join("\n")
    .match(/(?:undefined reference to|multiple definition of) [^;\n]+/g);
  if (linkErrors) return [...new Set(linkErrors)].join("; ");
  return errors[0]?.trim();
}

export function questionForCompile(build: BuildResult): string {
  const reason = clip(compileCause(build.log) ?? BUILD_STATUS_LABELS[build.status]);
  return `Bài của tôi không biên dịch được: ${reason}. ${ENDING}`;
}

function caseDetail(c: CaseResult): string {
  let detail = "";
  if (c.verdict === "wrong_exit_code" || c.verdict === "runtime_error") {
    const actual = c.exitCode === null ? "không có mã thoát" : `trả mã thoát ${c.exitCode}`;
    detail += ` Bài ${actual}, test mong đợi ${c.expectedExitCode}.`;
  }
  if (c.diff) {
    detail += ` Ở dòng ${c.diff.line}, test mong đợi ${side(c.diff.expected)} nhưng nhận được ${side(c.diff.actual)}.`;
  }
  return detail;
}

export function questionForCase(groupName: string, c: CaseResult): string {
  const test = `test "${clip(c.name)}" của nhóm "${clip(groupName)}"`;
  return `Bài của tôi không đạt ${test}: ${VERDICT_LABELS[c.verdict]}.${caseDetail(c)} ${ENDING}`;
}

export function questionForFinding(f: MemoryFinding): string {
  return `Khi chạy test "${clip(f.case)}", bài của tôi có lỗi bộ nhớ: ${FINDING_LABELS[f.code]}. ${ENDING}`;
}
