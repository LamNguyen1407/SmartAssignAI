// Types of the M4 contracts C3 (check result) and C9 (submission routes).

export type SubmissionStatus = "queued" | "running" | "done" | "failed";
export type SubmissionMode = "self_check" | "assessment";

export type Verdict =
  | "passed"
  | "wrong_output"
  | "wrong_exit_code"
  | "runtime_error"
  | "time_limit"
  | "memory_limit"
  | "output_limit"
  | "not_run";

export type GroupSkippedReason =
  | "rules_blocked"
  | "compile_failed"
  | "build_failed"
  | "job_time_limit";

export type MemorySkippedReason =
  | "rules_blocked"
  | "compile_failed"
  | "sanitizer_build_failed"
  | "run_incomplete"
  | "leak_check_unavailable";

export interface ResultSummary {
  rulesOk: boolean;
  compileOk: boolean;
  testsPassed: number;
  testsTotal: number;
  // null: memory could not be checked, which is not the same as clean.
  memoryClean: boolean | null;
}

export interface RuleViolation {
  code:
    | "missing_file"
    | "file_too_large"
    | "analysis_timeout"
    | "banned_include"
    | "banned_pattern";
  file: string;
  line: number | null;
  detail: string;
}

export interface BuildResult {
  ok: boolean;
  status: "ok" | "failed" | "time_limit" | "memory_limit" | "output_limit" | "skipped";
  exitCode: number | null;
  log: string;
  logTruncated: boolean;
}

export interface CaseResult {
  name: string;
  verdict: Verdict;
  exitCode: number | null;
  expectedExitCode: number;
  durationMs: number;
  diff: { line: number; expected: string | null; actual: string | null } | null;
  stderr: string | null;
}

export interface GroupResult {
  groupId: string;
  name: string;
  kind: "io" | "driver";
  visibility: "public" | "hidden";
  status: "ran" | "skipped";
  skippedReason: GroupSkippedReason | null;
  build: BuildResult | null;
  passed: number;
  total: number;
  cases: CaseResult[];
}

export interface MemoryFinding {
  code: "memory_leak" | "memory_error" | "undefined_behavior";
  groupId: string;
  case: string;
  summary: string;
}

export interface CheckResult {
  schemaVersion: 1;
  mode: SubmissionMode;
  summary: ResultSummary;
  rules: { ok: boolean; violations: RuleViolation[] };
  compile: BuildResult & { sanitizer: BuildResult };
  tests: {
    groups: GroupResult[];
    memory: {
      checked: boolean;
      detected: boolean;
      skippedReason: MemorySkippedReason | null;
      findings: MemoryFinding[];
    };
  };
  environment: {
    image: string;
    runTimeLimitMs: number;
    runMemoryMb: number;
    outputLimitBytes: number;
    sanitizerTimeFactor: number;
  };
}

export interface SubmissionView {
  id: string;
  assignmentId: string;
  mode: SubmissionMode;
  source: "student" | "bulk";
  status: SubmissionStatus;
  stage: string | null;
  files: { name: string; size: number; sha256: string }[];
  checkResult: CheckResult | null;
  error: { code: string; message: string } | null;
  reused: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SubmissionListItem {
  id: string;
  mode: SubmissionMode;
  source: "student" | "bulk";
  status: SubmissionStatus;
  stage: string | null;
  files: { name: string }[];
  summary: ResultSummary | null;
  errorCode: string | null;
  createdAt: string;
}

export interface QuotaStatus {
  used: number;
  // null for lecturers and admins, who are not counted.
  limit: number | null;
  remaining: number | null;
  resetAt: string;
}
