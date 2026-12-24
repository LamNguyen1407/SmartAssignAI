import {
  Assessment,
  AssessmentCriterion,
} from 'src/model/schemas/assessment.schema';
import { AssessmentResult, EvidenceRef } from '../ai/ai-contract';
import { effectiveScore, OutcomeRow, passedOf } from './aggregation';

// Tên thật của nhóm ẩn không bao giờ tới sinh viên (H4).
const HIDDEN_GROUP_NAME = 'Nhóm test ẩn';

export type StudentEvidence =
  | { kind: 'test_group'; name: string; passed: number; total: number }
  | { kind: 'static_rule'; rule: string; ok: boolean | null; detail: string }
  | { kind: 'code'; file: string; line: number };

export interface StudentReport {
  releasedAt: Date;
  compileOk: boolean;
  ruleViolations: AssessmentResult['rules']['violations'];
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
  // Chỉ có khi nhận xét của AI dựa trên một phần bài.
  aiCoverage?: { linesSent: number; linesTotal: number };
}

// Báo cáo sinh viên của bản đang công bố. Liệt kê từng field, không spread object nguồn: field thêm vào
// bản đánh giá sau này không tự lộ ra.
export function toStudentReport(doc: Assessment): StudentReport {
  return {
    releasedAt: doc.releasedAt,
    compileOk: doc.evidence.compile.ok,
    ruleViolations: doc.evidence.rules.violations.map(
      ({ code, file, line, detail }) => ({ code, file, line, detail }),
    ),
    outcomes: doc.outcomes.map(
      ({ level, code, description, attainment, met }) => ({
        level,
        code,
        description,
        attainment,
        met,
      }),
    ),
    criteria: doc.criteria.map((criterion) => {
      const score = effectiveScore(criterion);
      return {
        code: criterion.code,
        title: criterion.title,
        score,
        passed: passedOf(score, criterion.threshold),
        comment: commentOf(criterion),
        evidence: criterion.evidenceRefs.map(toStudentEvidence),
      };
    }),
    suggestions: doc.suggestions
      .filter(({ hidden }) => !hidden)
      .map(({ aiText, lecturerText }) => lecturerText ?? aiText),
    ...aiCoverageOf(doc),
  };
}

function aiCoverageOf({
  review: { status, linesSent, linesTotal },
}: Assessment): Pick<StudentReport, 'aiCoverage'> {
  return status === 'done' && linesSent < linesTotal
    ? { aiCoverage: { linesSent, linesTotal } }
    : {};
}

function commentOf(criterion: AssessmentCriterion): string | null {
  const aiComment =
    criterion.aiCommentFlag === 'wrong' ? null : criterion.aiComment;
  return criterion.lecturerComment ?? aiComment;
}

function toStudentEvidence(ref: EvidenceRef): StudentEvidence {
  switch (ref.kind) {
    case 'test_group':
      return {
        kind: ref.kind,
        // Chỉ nhóm chắc chắn công khai mới giữ tên.
        name: ref.visibility === 'public' ? ref.name : HIDDEN_GROUP_NAME,
        passed: ref.passed,
        total: ref.total,
      };
    case 'static_rule':
      return {
        kind: ref.kind,
        rule: ref.rule,
        ok: ref.ok,
        detail: ref.detail,
      };
    case 'code':
      return { kind: ref.kind, file: ref.file, line: ref.line };
  }
}
