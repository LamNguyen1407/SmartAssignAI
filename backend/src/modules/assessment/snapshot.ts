import {
  Assignment,
  DEFAULT_OUTCOME_THRESHOLD,
} from 'src/model/schemas/assignment.schema';
import { MAX_CRITERIA_PER_ASSIGNMENT } from 'src/model/schemas/criterion.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { TestGroup } from 'src/model/schemas/testGroup.schema';
import {
  AssessmentRequest,
  CriterionSnapshot,
  OutcomeSnapshot,
} from '../ai/ai-contract';
import { CriterionView } from '../criterion/criterion.service';
import {
  CheckSnapshot,
  snapshotCheckConfig,
} from '../submission/self-check-snapshot';

// Cấu hình chấm của bài tập lớn tại lúc nộp; sửa sau đó không đổi bài đã nộp.
export interface AssessmentSnapshot extends CheckSnapshot {
  mode: 'assessment';
  criteria: CriterionSnapshot[];
  outcomes: OutcomeSnapshot[];
  outcomeThreshold: number;
  policy: { protectedIdentifiers: string[]; maxCodeLines: number };
  llmReviewAllowed: boolean;
}

// Kiểm trên đúng dữ liệu sắp chụp: hai lần sửa cấu hình đua nhau có thể để lại một mã hay nhóm test
// không còn, và ai-api từ chối bản chụp như vậy.
export function isReadyForAssessment(args: {
  assignment: Assignment;
  testGroups: TestGroup[];
  criteria: CriterionView[];
  courseOutcomes: { code: string }[];
}): boolean {
  const { assignment, criteria } = args;
  const groups = new Set(args.testGroups.map((group) => String(group._id)));
  const outcomes = new Set(assignment.outcomes.map(({ code }) => code));
  const courseOutcomes = new Set(args.courseOutcomes.map(({ code }) => code));
  return (
    assignment.status === 'open' &&
    assignment.compileCommand !== null &&
    assignment.submitFiles.length > 0 &&
    outcomes.size > 0 &&
    criteria.length > 0 &&
    criteria.length <= MAX_CRITERIA_PER_ASSIGNMENT &&
    criteria.every(
      ({ evidence, outcomeCodes, config }) =>
        outcomeCodes.every((code) => outcomes.has(code)) &&
        (evidence !== 'tests' ||
          (config.groups as string[]).every((id) => groups.has(id))),
    ) &&
    assignment.outcomes.every((outcome) =>
      outcome.courseOutcomeCodes.every((code) => courseOutcomes.has(code)),
    )
  );
}

export function buildAssessmentSnapshot(args: {
  assignment: Assignment;
  starter: Pick<DocumentFile, 'storageId' | 'filename'> | null;
  testGroups: TestGroup[];
  criteria: CriterionView[];
  maxCodeLines: number;
  llmReviewAllowed: boolean;
}): AssessmentSnapshot {
  const { assignment } = args;
  return {
    ...snapshotCheckConfig(assignment, args.starter, args.testGroups),
    mode: 'assessment',
    criteria: args.criteria
      .map(
        (criterion) =>
          ({
            code: criterion.code,
            title: criterion.title,
            description: criterion.description,
            evidence: criterion.evidence,
            levels: criterion.levels,
            outcomeCodes: criterion.outcomeCodes,
            config: criterion.config,
            weight: criterion.weight,
            threshold: criterion.threshold,
          }) as CriterionSnapshot,
      )
      .sort((a, b) => (a.code < b.code ? -1 : 1)),
    outcomes: assignment.outcomes.map((outcome) => ({
      code: outcome.code,
      description: outcome.description,
      courseOutcomeCodes: [...outcome.courseOutcomeCodes],
    })),
    outcomeThreshold: assignment.outcomeThreshold ?? DEFAULT_OUTCOME_THRESHOLD,
    policy: {
      protectedIdentifiers: [...assignment.protectedIdentifiers],
      maxCodeLines: args.maxCodeLines,
    },
    llmReviewAllowed: args.llmReviewAllowed,
  };
}

export function buildOutcomeRequest(
  snapshot: AssessmentSnapshot,
  per: Pick<
    AssessmentRequest,
    'submissionId' | 'assignmentId' | 'studentRef' | 'files' | 'redactedLines'
  >,
): AssessmentRequest {
  return {
    submissionId: per.submissionId,
    assignmentId: per.assignmentId,
    mode: snapshot.mode,
    studentRef: per.studentRef,
    files: per.files.map(({ name, storageId, sha256, size }) => ({
      name,
      storageId,
      sha256,
      size,
    })),
    starter: snapshot.starter,
    compileCommand: snapshot.compileCommand,
    submitFiles: snapshot.submitFiles,
    rules: snapshot.rules,
    testGroups: snapshot.testGroups,
    llmReviewAllowed: snapshot.llmReviewAllowed,
    criteria: snapshot.criteria,
    outcomes: snapshot.outcomes,
    outcomeThreshold: snapshot.outcomeThreshold,
    policy: snapshot.policy,
    redactedLines: per.redactedLines,
  };
}
