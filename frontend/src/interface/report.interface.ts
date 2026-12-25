import type { CriterionEvidence } from "./criterion.interface";

// Types of the M6 contracts C1, C2, C3 and C8. Rates and attainments are in [0, 1];
// null means that there is no data, or for a count that it is hidden (1 to 4 students).

export interface OutcomeReportView {
  assignmentId: string;
  generatedAt: string;
  basis: {
    statuses: string[];
    includesDrafts: boolean;
    studentCount: number;
    pendingCount: number;
  };
  outcomeThreshold: number;
  outcomes: {
    code: string;
    description: string;
    courseOutcomeCodes: string[];
    submissionCount: number;
    meanAttainment: number | null;
    passRate: number | null;
    // Always 5 counts, one for each fifth of [0, 1].
    distribution: number[];
  }[];
  courseOutcomes: {
    code: string;
    description: string;
    submissionCount: number;
    meanAttainment: number | null;
    passRate: number | null;
  }[];
  criteria: {
    code: string;
    title: string;
    evidence: CriterionEvidence;
    outcomeCodes: string[];
    threshold: number;
    assessedCount: number;
    missingCount: number;
    failRate: number | null;
    meanScore: number | null;
    topIssues: { code: string; label: string; count: number }[];
  }[];
}

export interface BridgeReportView {
  assignmentId: string;
  generatedAt: string;
  sectionDepth: number;
  rows: {
    section: string;
    title: string | null;
    questionCount: number;
    escalationCount: number;
    wrongFeedbackRate: number | null;
    criteria: {
      code: string;
      title: string;
      failRate: number | null;
      meanScore: number | null;
    }[];
  }[];
  unmapped: { questionCount: number; escalationCount: number };
  codeRequestCount: number | null;
}

export interface ImprovementDraftView {
  id: string;
  assignmentId: string;
  aiGenerated: true;
  status: "ai_draft" | "edited";
  aiText: string;
  editedText: string | null;
  model: string;
  promptVersion: string;
  traceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeletedCounts {
  chatSessions: number;
  messages: number;
  escalations: number;
  notifications: number;
  quotas: number;
  tokens: number;
  submissions: number;
  assessments: number;
  files: number;
  account: number;
}
