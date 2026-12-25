import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  binIndex,
  buildOutcomeReport,
  criterionStats,
  selectLatest,
  topIssues,
} from './report-math';
import {
  EvidenceRef,
  OutcomeReportInput,
  ReportAssessment,
  ReportCriterion,
  ReportCriterionScore,
  ReportSubmission,
} from './report.types';

const { cases } = readContractJson('ai-contract/aggregation-cases.json');

const group = (
  groupId: string,
  passed: number,
  total = 4,
  name = groupId,
): EvidenceRef => ({
  kind: 'test_group',
  groupId,
  name,
  visibility: 'hidden',
  passed,
  total,
});
const rule = (name: string, ok: boolean | null): EvidenceRef => ({
  kind: 'static_rule',
  rule: name,
  ok,
  detail: 'chi tiết',
});

const c2: ReportCriterion = {
  code: 'C2',
  title: 'Tính tiền một phiên sạc đúng',
  evidence: 'tests',
  outcomeCodes: ['CĐR1'],
  threshold: 0.5,
  specSections: ['3.2'],
};

const scoreOf = (
  score: number | null,
  extra: Partial<ReportCriterionScore> = {},
): ReportCriterionScore => ({
  code: 'C2',
  threshold: 0.5,
  score,
  lecturerScore: null,
  lecturerLevel: null,
  evidenceRefs: [],
  ...extra,
});

let nextId = 0;
const submission = (
  assessment: ReportAssessment | null,
  extra: Partial<ReportSubmission> = {},
): ReportSubmission => {
  const id = String(++nextId).padStart(24, '0');
  return {
    id,
    source: 'student',
    studentRef: `ref-${id}`,
    createdAt: new Date('2026-12-10T08:00:00.000Z'),
    assessment,
    ...extra,
  };
};

const outcome = (
  code: string,
  attainment: number | null,
  level: 'assignment' | 'course' = 'assignment',
  met: boolean | null = attainment === null ? null : attainment >= 0.6,
) => ({ level, code, attainment, met });

const graded = (
  fields: Partial<ReportAssessment>,
  extra: Partial<ReportSubmission> = {},
) =>
  submission(
    { status: 'reviewed', criteria: [], outcomes: [], ...fields },
    extra,
  );

const report = (
  submissions: ReportSubmission[],
  extra: Partial<OutcomeReportInput> = {},
) =>
  buildOutcomeReport({
    assignmentId: '665f00000000000000000601',
    now: new Date('2026-12-11T09:00:00.000Z'),
    statuses: ['reviewed', 'released'],
    outcomeThreshold: 0.6,
    outcomes: [
      {
        code: 'CĐR1',
        description: 'Mô tả CĐR1',
        courseOutcomeCodes: ['L.O.1'],
      },
    ],
    courseOutcomes: [
      { code: 'L.O.1', description: 'Mô tả L.O.1' },
      { code: 'L.O.2', description: 'Không nối với đề' },
    ],
    criteria: [c2],
    submissions,
    ...extra,
  });

// Số của F-M6-3: ba bài được tính, một bài còn là nháp.
const classOfFour = () => [
  graded({
    outcomes: [outcome('CĐR1', 0.9), outcome('L.O.1', 0.8, 'course')],
    criteria: [scoreOf(1)],
  }),
  graded({
    outcomes: [outcome('CĐR1', 0.5), outcome('L.O.1', 0.45, 'course')],
    criteria: [scoreOf(0.9, { lecturerScore: 1 / 3, lecturerLevel: 1 })],
  }),
  graded({
    status: 'released',
    outcomes: [outcome('CĐR1', 0.65), outcome('L.O.1', 0.533333, 'course')],
    criteria: [scoreOf(2 / 3)],
  }),
  graded({
    status: 'draft',
    outcomes: [outcome('CĐR1', 0.1), outcome('L.O.1', 0.1, 'course')],
    criteria: [scoreOf(0)],
  }),
];

describe('buildOutcomeReport', () => {
  it('outcome means, pass rate and distribution', () => {
    const r = report(classOfFour());
    expect(r.basis).toEqual({
      statuses: ['reviewed', 'released'],
      includesDrafts: false,
      studentCount: 3,
      pendingCount: 1,
    });
    expect(r.outcomes).toEqual([
      {
        code: 'CĐR1',
        description: 'Mô tả CĐR1',
        courseOutcomeCodes: ['L.O.1'],
        submissionCount: 3,
        meanAttainment: 0.683333,
        passRate: 0.666667,
        distribution: [0, 0, 1, 1, 1],
      },
    ]);
  });

  it('computed boundary attainment follows the stored flag', () => {
    const attainment = (1 * 1 + (2 / 3) * 2 + (1 / 3) * 2) / 5;
    expect(attainment).toBeLessThan(0.6);
    const passRate = (met: boolean) =>
      report([
        graded({ outcomes: [outcome('CĐR1', attainment, 'assignment', met)] }),
      ]).outcomes[0].passRate;
    expect(passRate(true)).toBe(1);
    expect(passRate(false)).toBe(0);
  });

  it('course outcomes average stored course-level attainment', () => {
    expect(report(classOfFour()).courseOutcomes).toEqual([
      {
        code: 'L.O.1',
        description: 'Mô tả L.O.1',
        submissionCount: 3,
        meanAttainment: 0.594444,
        passRate: 0.333333,
      },
    ]);
  });

  it('keeps assignment and course outcomes with the same code apart', () => {
    const r = report(
      [graded({ outcomes: [outcome('X', 0.9), outcome('X', 0.3, 'course')] })],
      {
        outcomes: [{ code: 'X', description: 'a', courseOutcomeCodes: ['X'] }],
        courseOutcomes: [{ code: 'X', description: 'b' }],
      },
    );
    expect(r.outcomes[0].meanAttainment).toBe(0.9);
    expect(r.courseOutcomes[0].meanAttainment).toBe(0.3);
  });

  it('outcome without data', () => {
    const r = report([graded({ outcomes: [outcome('CĐR1', null)] })]);
    expect(r.outcomes[0]).toMatchObject({
      submissionCount: 0,
      meanAttainment: null,
      passRate: null,
      distribution: [0, 0, 0, 0, 0],
    });
    expect(r.courseOutcomes[0]).toMatchObject({
      submissionCount: 0,
      meanAttainment: null,
      passRate: null,
    });
  });

  it('latest submission wins over an older released one', () => {
    const student = { studentRef: 'same' };
    const older = graded(
      { status: 'released', outcomes: [outcome('CĐR1', 0.9)] },
      { ...student, createdAt: new Date('2026-12-01T00:00:00.000Z') },
    );
    const newer = graded(
      { status: 'draft', outcomes: [outcome('CĐR1', 0.3)] },
      { ...student, createdAt: new Date('2026-12-02T00:00:00.000Z') },
    );

    const byDefault = report([newer, older]);
    expect(byDefault.basis).toMatchObject({ studentCount: 0, pendingCount: 1 });
    expect(byDefault.outcomes[0].meanAttainment).toBeNull();

    const withDrafts = report([newer, older], {
      statuses: ['draft', 'reviewed', 'released'],
    });
    expect(withDrafts.basis).toMatchObject({
      includesDrafts: true,
      studentCount: 1,
      pendingCount: 0,
    });
    expect(withDrafts.outcomes[0].meanAttainment).toBe(0.3);
  });

  it('counts a submission without an assessment as pending', () => {
    expect(report([submission(null)]).basis).toMatchObject({
      studentCount: 0,
      pendingCount: 1,
    });
  });
});

describe('selectLatest', () => {
  it('breaks a tie by the greater id and keeps sources apart', () => {
    const at = { studentRef: 'same' };
    const low = submission(null, at);
    const high = submission(null, at);
    const bulk = submission(null, { ...at, source: 'bulk' });
    expect(selectLatest([high, low, bulk])).toEqual([high, bulk]);
    expect(selectLatest([low, high, bulk])).toEqual([high, bulk]);
  });
});

describe('criterionStats', () => {
  const stats = (
    scores: ReportCriterionScore[],
    criterion: ReportCriterion = c2,
  ) =>
    criterionStats(
      criterion,
      scores.map((score) => graded({ criteria: [score] })),
    );

  it('criterion pass follows the threshold stored with the assessment', () => {
    expect(
      stats([scoreOf(0.6, { threshold: 0.5 })], { ...c2, threshold: 0.9 }),
    ).toMatchObject({ assessedCount: 1, failRate: 0 });
  });

  it('criterion fail rate uses the effective score', () => {
    const r = report(classOfFour()).criteria[0];
    expect(r).toMatchObject({
      code: 'C2',
      threshold: 0.5,
      assessedCount: 3,
      missingCount: 0,
      failRate: 0.333333,
      meanScore: 0.666667,
    });
  });

  it.each<[string, any]>(cases.map((c) => [c.name, c]))(
    'criteria agree with shared aggregation vectors: %s',
    (_, vector) => {
      const counted = [
        graded({
          criteria: vector.criteria.map((criterion) => ({
            ...criterion,
            evidenceRefs: [],
          })),
        }),
      ];
      vector.expected.criteria.forEach((expected) => {
        const result = criterionStats({ ...c2, code: expected.code }, counted);
        if (expected.effectiveScore === null) {
          expect(result.meanScore).toBeNull();
        } else {
          expect(result.meanScore).toBeCloseTo(expected.effectiveScore, 6);
        }
        expect(result.failRate).toBe(
          expected.passed === null ? null : expected.passed ? 0 : 1,
        );
      });
    },
  );

  it('missing scores leave the denominator', () => {
    expect(stats([scoreOf(1), scoreOf(null), scoreOf(0)])).toMatchObject({
      assessedCount: 2,
      missingCount: 1,
      failRate: 0.5,
      meanScore: 0.5,
    });
    expect(stats([scoreOf(null)])).toEqual({
      assessedCount: 0,
      missingCount: 1,
      failRate: null,
      meanScore: null,
      failing: [],
    });
  });

  it('counts an assessment without the criterion as missing', () => {
    expect(stats([scoreOf(1, { code: 'C9' })])).toMatchObject({
      assessedCount: 0,
      missingCount: 1,
    });
  });
});

describe('binIndex', () => {
  it('boundary values bin and pass correctly', () => {
    expect([0, 0.2, 0.4, 0.6, 0.8, 1].map(binIndex)).toEqual([
      0, 1, 2, 3, 4, 4,
    ]);
    // 0,6 tính ra vẫn ở ô của 0,6.
    expect(binIndex(0.5999999999999999)).toBe(3);
    const atThreshold = criterionStats(c2, [
      graded({ criteria: [scoreOf(0.6, { threshold: 0.6 })] }),
    ]);
    expect(atThreshold.failRate).toBe(0);
  });
});

describe('topIssues', () => {
  it('top issues are counted, sorted and capped', () => {
    const failing = [
      scoreOf(0, {
        evidenceRefs: [
          group('b', 1, 4, 'biên'),
          rule('no_goto', false),
          group('a', 0),
          rule('max_len', false),
          group('full', 4),
        ],
      }),
      scoreOf(0, {
        evidenceRefs: [
          group('b', 3, 4, 'biên'),
          rule('no_goto', false),
          group('a', 2),
          rule('ok_rule', true),
          rule('unknown_rule', null),
        ],
      }),
      scoreOf(0, {
        evidenceRefs: [
          group('b', 0, 4, 'biên'),
          group('a', 2),
          { kind: 'code', file: 'main.cpp', line: 3 },
        ],
      }),
    ];
    expect(topIssues(failing)).toEqual([
      { code: 'test_group:a', label: 'Nhóm test: a', count: 3 },
      { code: 'test_group:b', label: 'Nhóm test: biên', count: 3 },
      { code: 'static_rule:no_goto', label: 'Luật: no_goto', count: 2 },
    ]);
  });

  it('takes issues only from submissions that fail the criterion', () => {
    const r = report([
      graded({
        criteria: [scoreOf(0.9, { evidenceRefs: [group('a', 3)] })],
      }),
      graded({ criteria: [scoreOf(0.1, { evidenceRefs: [group('b', 0)] })] }),
    ]);
    expect(r.criteria[0].topIssues.map(({ code }) => code)).toEqual([
      'test_group:b',
    ]);
  });
});
