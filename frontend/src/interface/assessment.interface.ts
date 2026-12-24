// Types of the M5 contracts H2 and H4 (assessments, their review and the student report).

import type { CriterionEvidence, StaticRule } from "./criterion.interface";
import type {
  CaseResult,
  CheckResult,
  GroupResult,
  MemorySkippedReason,
  ResultSummary,
  RuleViolation,
} from "./submission.interface";

export type AssessmentStatus = "draft" | "reviewed" | "released";
export type ReviewLevel = 0 | 1 | 2 | 3;

// null attainment: no criterion of the outcome has enough evidence.
export interface OutcomeRow {
  level: "assignment" | "course";
  code: string;
  description: string;
  attainment: number | null;
  met: boolean | null;
}

export type EvidenceRef =
  | {
      kind: "test_group";
      groupId: string;
      name: string;
      visibility: "public" | "hidden";
      passed: number;
      total: number;
    }
  | { kind: "static_rule"; rule: StaticRule["kind"]; ok: boolean | null; detail: string }
  | { kind: "code"; file: string; line: number };

export interface AssessmentCriterionView {
  code: string;
  title: string;
  evidence: CriterionEvidence;
  weight: number;
  threshold: number;
  outcomeCodes: string[];
  levels: string[];
  score: number | null;
  passed: boolean | null;
  aiLevel: number | null;
  aiComment: string | null;
  evidenceRefs: EvidenceRef[];
  lecturerScore: number | null;
  lecturerLevel: ReviewLevel | null;
  lecturerComment: string | null;
  aiCommentFlag: "wrong" | null;
  effectiveScore: number | null;
  effectivePassed: boolean | null;
}

// The cases of a hidden group keep only their name and verdict.
export type AssessmentCase = Omit<CaseResult, "expectedExitCode" | "durationMs"> & {
  expectedExitCode: number | null;
  durationMs: number | null;
};

export type AssessmentGroup = Omit<GroupResult, "cases"> & { cases: AssessmentCase[] };

export interface StaticResult {
  image: string;
  cppcheck: {
    status: "ok" | "tool_error";
    reason: "image_missing" | "tool_failed" | "unreadable" | null;
    errorCount: number;
    warningCount: number;
    findings: { id: string; severity: string; file: string; line: number; message: string }[];
  };
  lizardStatus: "ok" | "tool_error";
  functions: {
    file: string;
    name: string;
    startLine: number;
    endLine: number;
    ccn: number;
    nloc: number;
  }[];
}

export interface AssessmentEvidence {
  summary: ResultSummary;
  rules: CheckResult["rules"];
  compile: CheckResult["compile"];
  tests: {
    groups: AssessmentGroup[];
    memory: Omit<CheckResult["tests"]["memory"], "skippedReason"> & {
      skippedReason: MemorySkippedReason | "evidence_untrusted" | null;
    };
  };
  static: StaticResult;
}

export interface AssessmentSuggestion {
  aiText: string;
  lecturerText: string | null;
  hidden: boolean;
}

export interface AssessmentView {
  id: string;
  submissionId: string;
  assignmentId: string;
  source: "student" | "bulk";
  studentLabel: string | null;
  status: AssessmentStatus;
  revision: number;
  // The position of a file is its `:index` in `GET /submissions/:id/files/:index`.
  files: { name: string; size: number }[];
  criteria: AssessmentCriterionView[];
  outcomes: OutcomeRow[];
  outcomeThreshold: number;
  suggestions: AssessmentSuggestion[];
  evidence: AssessmentEvidence;
  review: {
    status: "done" | "skipped" | "failed";
    reason: string | null;
    droppedComments: number;
    model: string | null;
    traceId: string | null;
    // Lines of code the AI read in full (not hidden, not cut), out of all lines; null when no prompt was built.
    linesSent: number | null;
    linesTotal: number | null;
  };
  lastEditedBy: string | null; // a user id
  lastEditedAt: string | null;
  reviewedAt: string | null;
  releasedAt: string | null;
  releases: { number: number; releasedAt: string; withdrawnAt: string | null }[];
  createdAt: string;
}

export interface CriterionPatch {
  code: string;
  lecturerScore?: number | null;
  lecturerLevel?: ReviewLevel | null;
  lecturerComment?: string | null;
  aiCommentFlag?: "wrong" | null;
}

export interface SuggestionPatch {
  index: number;
  lecturerText?: string | null;
  hidden?: boolean;
}

export interface AssessmentPatch {
  revision: number;
  criteria?: CriterionPatch[];
  suggestions?: SuggestionPatch[];
}

export type StudentEvidence =
  | { kind: "test_group"; name: string; passed: number; total: number }
  | { kind: "static_rule"; rule: StaticRule["kind"]; ok: boolean | null; detail: string }
  | { kind: "code"; file: string; line: number };

export interface StudentReport {
  releasedAt: string;
  compileOk: boolean;
  ruleViolations: RuleViolation[];
  outcomes: OutcomeRow[];
  criteria: {
    code: string;
    title: string;
    score: number | null;
    passed: boolean | null;
    comment: string | null;
    evidence: StudentEvidence[];
  }[];
  suggestions: string[];
  // Only present when the AI read a part of the code.
  aiCoverage?: { linesSent: number; linesTotal: number };
}

export type BulkSkipReason =
  | "no_files"
  | "file_too_large"
  | "duplicate_file"
  | "too_many_students"
  | "label_too_long";

export interface BulkUploadResult {
  created: number;
  reused: number;
  skipped: { label: string; reason: BulkSkipReason }[];
  submissionIds: string[];
}
