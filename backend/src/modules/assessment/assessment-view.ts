import {
  Assessment,
  AssessmentCriterion,
  AssessmentEvidence,
  AssessmentStatus,
  AssessmentSuggestion,
} from 'src/model/schemas/assessment.schema';
import {
  Submission,
  SubmissionSource,
} from 'src/model/schemas/submission.schema';
import { ReviewOutcome } from '../ai/ai-contract';
import { effectiveScore, OutcomeRow, passedOf } from './aggregation';

export interface AssessmentCriterionView extends AssessmentCriterion {
  effectiveScore: number | null;
  effectivePassed: boolean | null;
}

// Chỉ cho người quản lý bài: có tên case của nhóm ẩn và tên sinh viên (H4).
export interface AssessmentView {
  id: string;
  submissionId: string;
  assignmentId: string;
  source: SubmissionSource;
  studentLabel: string | null;
  status: AssessmentStatus;
  revision: number;
  files: { name: string; size: number }[];
  criteria: AssessmentCriterionView[];
  outcomes: OutcomeRow[];
  outcomeThreshold: number;
  suggestions: AssessmentSuggestion[];
  evidence: AssessmentEvidence;
  review: ReviewOutcome;
  lastEditedBy: string | null; // id người dùng
  lastEditedAt: Date | null;
  reviewedAt: Date | null;
  releasedAt: Date | null;
  releases: { number: number; releasedAt: Date; withdrawnAt: Date | null }[];
  createdAt: Date;
}

export interface OutcomeSummaryRow {
  code: string;
  attainment: number | null;
  met: boolean | null;
}

export function toAssessmentView(
  doc: Assessment,
  submission: Pick<Submission, 'studentLabel' | 'files'>,
): AssessmentView {
  return {
    id: String(doc._id),
    submissionId: String(doc.submissionId),
    assignmentId: String(doc.assignmentId),
    source: doc.source,
    studentLabel: submission.studentLabel,
    status: doc.status,
    revision: doc.revision,
    files: submission.files.map(({ name, size }) => ({ name, size })),
    criteria: doc.criteria.map((criterion) => {
      const score = effectiveScore(criterion);
      return {
        ...criterion,
        effectiveScore: score,
        effectivePassed: passedOf(score, criterion.threshold),
      };
    }),
    outcomes: doc.outcomes,
    outcomeThreshold: doc.outcomeThreshold,
    suggestions: doc.suggestions,
    evidence: doc.evidence,
    review: doc.review,
    lastEditedBy: doc.lastEditedBy ? String(doc.lastEditedBy) : null,
    lastEditedAt: doc.lastEditedAt ?? null,
    reviewedAt: doc.reviewedAt,
    releasedAt: doc.releasedAt,
    releases: doc.releases.map(({ number, releasedAt, withdrawnAt }) => ({
      number,
      releasedAt,
      withdrawnAt,
    })),
    createdAt: (doc as Assessment & { createdAt: Date }).createdAt,
  };
}

// Mức đạt chuẩn đầu ra của đề, cho hàng đợi của giảng viên.
export function toOutcomeSummary(
  doc: Pick<Assessment, 'outcomes'>,
): OutcomeSummaryRow[] {
  return doc.outcomes
    .filter(({ level }) => level === 'assignment')
    .map(({ code, attainment, met }) => ({ code, attainment, met }));
}
