import { AssessmentCriterion } from 'src/model/schemas/assessment.schema';
import { EvidenceRef } from '../ai/ai-contract';

export type { EvidenceRef };

// Hình của C1 (hợp đồng M6).
export interface OutcomeReportView {
  assignmentId: string;
  generatedAt: string;
  basis: {
    statuses: ReportAssessment['status'][];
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
    evidence: ReportCriterion['evidence'];
    outcomeCodes: string[];
    threshold: number;
    assessedCount: number;
    missingCount: number;
    failRate: number | null;
    meanScore: number | null;
    topIssues: { code: string; label: string; count: number }[];
  }[];
}

// Hình của C2 (hợp đồng M6).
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

export type ReportCriterionScore = Pick<
  AssessmentCriterion,
  | 'code'
  | 'threshold'
  | 'score'
  | 'lecturerScore'
  | 'lecturerLevel'
  | 'evidenceRefs'
>;

export type ReportAssessment = {
  status: 'draft' | 'reviewed' | 'released';
  criteria: ReportCriterionScore[];
  outcomes: {
    level: 'assignment' | 'course';
    code: string;
    attainment: number | null;
    met: boolean | null;
  }[];
};

export type ReportSubmission = {
  id: string;
  source: string;
  studentRef: string;
  createdAt: Date;
  assessment: ReportAssessment | null;
};

export type ReportCriterion = {
  code: string;
  title: string;
  evidence: 'tests' | 'static' | 'review';
  outcomeCodes: string[];
  threshold: number;
  specSections: string[];
};

export type OutcomeReportInput = {
  assignmentId: string;
  now: Date;
  statuses: ReportAssessment['status'][];
  outcomeThreshold: number;
  outcomes: {
    code: string;
    description: string;
    courseOutcomeCodes: string[];
  }[];
  courseOutcomes: { code: string; description: string }[];
  criteria: ReportCriterion[];
  submissions: ReportSubmission[];
};
