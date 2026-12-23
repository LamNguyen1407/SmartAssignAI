import { assignmentSeed } from '../../../test/helpers/check-config-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { newId } from '../../../test/helpers/fake-model';
import { CriterionView } from '../criterion/criterion.service';
import { canonicalJson, sha256Hex } from '../submission/snapshot-hash';
import {
  buildAssessmentSnapshot,
  buildOutcomeRequest,
  isReadyForAssessment,
} from './snapshot';

const F1 = readContractJson(
  'ai-contract/assessment-request-assessment-mode.json',
);

const assignment = (fields: object = {}): any =>
  assignmentSeed({
    _id: F1.assignmentId,
    courseId: newId(),
    lecturerIds: [newId()],
    compileCommand: F1.compileCommand,
    submitFiles: F1.submitFiles,
    rules: F1.rules,
    outcomes: F1.outcomes,
    protectedIdentifiers: F1.policy.protectedIdentifiers,
    ...fields,
  });
const testGroups: any[] = F1.testGroups.map(({ groupId, ...group }) => ({
  ...group,
  _id: groupId,
  // Nhóm công khai dùng lệnh của bài.
  compileCommand: group.visibility === 'public' ? null : group.compileCommand,
}));
const criterion = (snapshot: object): CriterionView =>
  ({
    ...snapshot,
    id: newId(),
    assignmentId: F1.assignmentId,
    specSections: ['3.1'],
    revision: 4,
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as CriterionView;
const criteria = F1.criteria.map(criterion);

const build = (args: object = {}) =>
  buildAssessmentSnapshot({
    assignment: assignment(),
    starter: F1.starter,
    testGroups,
    criteria,
    maxCodeLines: 10,
    llmReviewAllowed: true,
    ...args,
  });
const hash = (snapshot: object) => sha256Hex(canonicalJson(snapshot));

describe('buildOutcomeRequest', () => {
  it('matches ai-contract/assessment-request-assessment-mode.json', () => {
    const request = buildOutcomeRequest(build(), {
      submissionId: F1.submissionId,
      assignmentId: F1.assignmentId,
      studentRef: F1.studentRef,
      files: F1.files,
      redactedLines: F1.redactedLines,
    });
    expect(request).toEqual(F1);
  });
});

describe('buildAssessmentSnapshot', () => {
  it('does not depend on the order of the criteria or of the keys', () => {
    const shuffled = [...criteria]
      .reverse()
      .map((c) => Object.fromEntries(Object.entries(c).reverse()));
    expect(hash(build({ criteria: shuffled }))).toBe(hash(build()));
  });

  it.each<[string, () => object]>([
    [
      'the weight of a criterion',
      () => ({
        criteria: criteria.map((c) =>
          c.code === 'S1' ? { ...c, weight: 3 } : c,
        ),
      }),
    ],
    ['llmReviewAllowed', () => ({ llmReviewAllowed: false })],
    [
      'the outcome threshold',
      () => ({ assignment: assignment({ outcomeThreshold: 0.7 }) }),
    ],
    ['a hidden test group', () => ({ testGroups: testGroups.slice(0, 1) })],
  ])('gets another hash when %s changes', (_, change) => {
    expect(hash(build(change()))).not.toBe(hash(build()));
  });

  it('keeps a threshold of 0', () => {
    const snapshot = build({ assignment: assignment({ outcomeThreshold: 0 }) });
    expect(snapshot.outcomeThreshold).toBe(0);
  });

  it('carries nothing about people or bookkeeping', () => {
    const text = JSON.stringify(build());
    for (const key of [
      'specSections',
      'revision',
      'createdAt',
      'lecturerIds',
      'userId',
      'uploadedBy',
    ]) {
      expect(text).not.toContain(key);
    }
  });
});

describe('isReadyForAssessment', () => {
  const courseOutcomes = ['L.O.1', 'L.O.2', 'L.O.3'].map((code) => ({ code }));
  const ready = (args: object = {}) =>
    isReadyForAssessment({
      assignment: assignment(),
      testGroups,
      criteria,
      courseOutcomes,
      ...args,
    });
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...criteria[0],
      code: `C${i}`,
    }));

  it('accepts a complete configuration, up to 50 criteria', () => {
    expect(ready()).toBe(true);
    expect(ready({ criteria: many(50) })).toBe(true);
  });

  it.each<[string, () => object]>([
    [
      'an assignment that is not open',
      () => ({ assignment: assignment({ status: 'archived' }) }),
    ],
    [
      'no compile command',
      () => ({ assignment: assignment({ compileCommand: null }) }),
    ],
    [
      'no file to submit',
      () => ({ assignment: assignment({ submitFiles: [] }) }),
    ],
    ['no outcome', () => ({ assignment: assignment({ outcomes: [] }) })],
    ['no criterion', () => ({ criteria: [] })],
    ['51 criteria', () => ({ criteria: many(51) })],
    ['a deleted test group', () => ({ testGroups: testGroups.slice(1) })],
    [
      'a deleted outcome',
      () => ({ assignment: assignment({ outcomes: F1.outcomes.slice(1) }) }),
    ],
    [
      'a deleted course outcome',
      () => ({ courseOutcomes: courseOutcomes.slice(1) }),
    ],
  ])('refuses %s', (_, change) => {
    expect(ready(change())).toBe(false);
  });
});
