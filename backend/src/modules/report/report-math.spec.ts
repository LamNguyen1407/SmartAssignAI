import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  buildQuestionReport,
  QuestionReport,
  ReportMessage,
} from './question-report';
import {
  binIndex,
  buildBridgeReport,
  buildOutcomeReport,
  criterionStats,
  groupSizes,
  outlineTitles,
  rollUpCitations,
  sectionKey,
  selectLatest,
  gradedSizes,
  suppressSmallGroups,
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

  it('forgives a float error just below the threshold', () => {
    const score = 0.7999999999999999;
    expect(stats([scoreOf(score, { threshold: 0.8 })]).failRate).toBe(0);
  });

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

  it('ignores passed groups and rules that hold or could not be checked', () => {
    const evidenceRefs = [group('full', 4), rule('ok', true), rule('?', null)];
    expect(topIssues([scoreOf(0, { evidenceRefs })])).toEqual([]);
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

const NOW = new Date('2026-12-11T09:00:00.000Z');
const cite = (section: string, sectionNo: string | null = null) => ({
  kind: 'spec',
  section,
  sectionNo,
});
const faq = { kind: 'faq', section: 'FAQ 1', sectionNo: null };
const answer = (
  citations: ReportMessage['citations'],
  extra: Partial<ReportMessage> = {},
): ReportMessage => ({
  id: String(++nextId).padStart(24, '0'),
  status: 'answered',
  citations,
  ...extra,
});
const questionsOf = (messages: ReportMessage[]) =>
  buildQuestionReport({
    assignmentId: 'a1',
    messages: rollUpCitations(messages, 2),
    escalatedMessageIds: new Set(),
    now: NOW,
  });
const bridge = (extra: Partial<Parameters<typeof buildBridgeReport>[0]> = {}) =>
  buildBridgeReport({
    assignmentId: 'a1',
    now: NOW,
    depth: 2,
    titles: new Map(),
    questions: questionsOf([]),
    codeAskers: 0,
    criteria: [],
    counted: [],
    ...extra,
  });

describe('section keys', () => {
  it('section keys roll up to depth 2', () => {
    expect(sectionKey('3.2.1')).toBe('3.2');
    expect(sectionKey('3.2')).toBe('3.2');
    expect(sectionKey('3')).toBe('3');
    expect(sectionKey('Phụ lục A')).toBeNull();
  });

  it('takes titles from every numbered heading of the outline', () => {
    const titles = outlineTitles([
      { sectionPath: [] },
      { sectionPath: ['3. Nhiệm vụ', '3.2. Nhiệm vụ 2', 'Ví dụ'] },
      { sectionPath: ['3. Nhiệm vụ', '3.10 Nhiệm vụ 10'] },
    ]);
    expect([...titles]).toEqual([
      ['3', '3. Nhiệm vụ'],
      ['3.2', '3.2. Nhiệm vụ 2'],
      ['3.10', '3.10 Nhiệm vụ 10'],
    ]);
  });
});

describe('rollUpCitations', () => {
  it('rolled-up citations count each message once', () => {
    const report = questionsOf([
      answer([cite('3.2. Nhiệm vụ 2', '3.2'), cite('3.2.1. Ví dụ')]),
      answer([cite('Phụ lục')]),
      answer([faq]),
    ]);
    expect(
      report.sections.map(({ key, questions }) => [key, questions]),
    ).toEqual([['3.2', 1]]);
    expect(report.unsectioned.questions).toBe(2);
    expect(report.totals.answeredByFaq).toBe(1);
  });
});

describe('groupSizes', () => {
  it('group sizes count people, not messages', () => {
    const inSection = [1, 2, 3].map(() => answer([cite('', '3.2')]));
    const rated = answer([cite('', '3.2')], { feedback: { rating: 'wrong' } });
    const declined = [1, 2].map(() => answer([], { status: 'declined_code' }));
    const messages = [...inSection, rated, ...declined];
    const askerOf = new Map(messages.map(({ id }) => [id, 'u1']));
    askerOf.set(rated.id, 'u2');
    const sizes = groupSizes(
      messages,
      new Set([inSection[0].id, inSection[1].id]),
      askerOf,
    );
    expect([...sizes.sections]).toEqual([
      ['3.2', { askers: 2, escalators: 1, raters: 1 }],
    ]);
    expect(sizes.unmapped).toEqual({ askers: 1, escalators: 0, raters: 0 });
    expect(sizes.codeAskers).toBe(1);
  });
});

describe('buildBridgeReport', () => {
  const stats = {
    questions: 10,
    escalations: 1,
    rated: 6,
    wrong: 1,
    wrongRate: 1 / 6,
  };
  const questions = (
    section: Partial<typeof stats> = {},
    declinedCode = 7,
  ): QuestionReport => {
    const empty = questionsOf([]);
    return {
      ...empty,
      totals: { ...empty.totals, declinedCode },
      sections: [{ key: '3.2', label: '3.2', ...stats, ...section }],
      unsectioned: { ...stats, questions: 4, escalations: 2 },
    };
  };

  it('sorts sections numerically', () => {
    const r = bridge({
      questions: questionsOf([answer([cite('', '3.10'), cite('', '4')])]),
      criteria: [{ ...c2, specSections: ['3.9', '3.2.1'] }],
    });
    expect(r.rows.map(({ section }) => section)).toEqual([
      '3.2',
      '3.9',
      '3.10',
      '4',
    ]);
  });

  it('maps question stats onto rows', () => {
    const r = bridge({ questions: questions(), codeAskers: 5 });
    expect(r).toEqual({
      assignmentId: 'a1',
      generatedAt: '2026-12-11T09:00:00.000Z',
      sectionDepth: 2,
      rows: [
        {
          section: '3.2',
          title: null,
          questionCount: 10,
          escalationCount: 1,
          wrongFeedbackRate: 0.166667,
          criteria: [],
        },
      ],
      unmapped: { questionCount: 4, escalationCount: 2 },
      codeRequestCount: 7,
    });
    expect(
      bridge({ questions: questions({ wrongRate: null }) }).rows[0]
        .wrongFeedbackRate,
    ).toBeNull();
  });

  it('code request count is hidden below five students', () => {
    const count = (declinedCode: number, codeAskers: number) =>
      bridge({ questions: questions({}, declinedCode), codeAskers })
        .codeRequestCount;
    expect(count(9, 1)).toBeNull();
    expect(count(9, 4)).toBeNull();
    expect(count(9, 5)).toBe(9);
    expect(count(0, 0)).toBe(0);
  });

  it('criteria join rows through specSections once', () => {
    const counted = classOfFour().slice(0, 3);
    const r = bridge({
      criteria: [{ ...c2, specSections: ['3.2', '3.2.1'] }],
      counted,
    });
    const { failRate, meanScore } = criterionStats(c2, counted);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].criteria).toEqual([
      { code: 'C2', title: c2.title, failRate, meanScore },
    ]);
    expect(failRate).toBe(0.333333);
  });

  it('rows exist with only questions or only criteria', () => {
    const r = bridge({
      titles: outlineTitles([{ sectionPath: ['2. Dữ liệu', '2.2. Đầu vào'] }]),
      questions: questionsOf([answer([cite('', '2.2')])]),
      criteria: [{ ...c2, specSections: ['3.4'] }],
    });
    expect(r.rows).toEqual([
      expect.objectContaining({
        section: '2.2',
        title: '2.2. Đầu vào',
        questionCount: 1,
        criteria: [],
      }),
      {
        section: '3.4',
        title: null,
        questionCount: 0,
        escalationCount: 0,
        wrongFeedbackRate: null,
        criteria: [
          { code: 'C2', title: c2.title, failRate: null, meanScore: null },
        ],
      },
    ]);
  });
});

it('gradedSizes counts only the students who are certain to be different', () => {
  const both = {
    criteria: [scoreOf(1)],
    outcomes: [outcome('CĐR1', 0.9)],
  };
  const sizes = gradedSizes({
    statuses: ['reviewed'],
    criteria: [c2],
    outcomes: [{ code: 'CĐR1', description: '', courseOutcomeCodes: [] }],
    submissions: [
      graded(both),
      graded({ ...both, criteria: [scoreOf(null)] }),
      graded({ ...both, status: 'draft' }),
      graded(both, { source: 'bulk' }),
      graded(
        { ...both, outcomes: [outcome('CĐR1', null)] },
        { source: 'bulk' },
      ),
      graded(both, { source: 'bulk' }),
    ],
  });
  expect(sizes).toEqual({
    all: 3,
    criteria: new Map([['C2', 3]]),
    outcomes: new Map([['CĐR1', 2]]),
  });
});

describe('suppressSmallGroups', () => {
  const row = (section: string) => ({
    section,
    title: null,
    questionCount: 12,
    escalationCount: 9,
    wrongFeedbackRate: 0.25,
    criteria: [
      { code: 'C1', title: 'Tiêu chí 1', failRate: 0.5, meanScore: 0.4 },
      { code: 'C2', title: 'Tiêu chí 2', failRate: 0.2, meanScore: 0.7 },
    ],
  });
  const sizes = (askers: number, escalators: number, raters: number) => ({
    askers,
    escalators,
    raters,
  });
  // Đủ bài ở mọi số, nhưng C1 và CĐR1 chỉ chắc có 4 người.
  const outcomes = {
    ...report([]),
    outcomes: [8, 8].map((submissionCount, i) => ({
      code: `CĐR${i + 1}`,
      description: 'Mô tả',
      courseOutcomeCodes: [],
      submissionCount,
      meanAttainment: 0.5,
      passRate: 0.6,
      distribution: [0, 0, 0, 0, 0],
    })),
    criteria: [8, 8].map((assessedCount, i) => ({
      ...report([]).criteria[0],
      code: `C${i + 1}`,
      assessedCount,
      missingCount: 0,
    })),
  };
  const suppressed = suppressSmallGroups(
    {
      ...bridge(),
      rows: [
        row('1'),
        row('2'),
        { ...row('3'), questionCount: 0, escalationCount: 0 },
      ],
      unmapped: { questionCount: 7, escalationCount: 3 },
    },
    {
      sections: new Map([
        ['1', sizes(4, 1, 4)],
        ['2', sizes(5, 5, 5)],
      ]),
      unmapped: sizes(5, 2, 0),
      codeAskers: 0,
    },
    {
      all: 5,
      criteria: new Map([
        ['C1', 4],
        ['C2', 5],
      ]),
      outcomes: new Map([
        ['CĐR1', 4],
        ['CĐR2', 5],
      ]),
    },
    outcomes,
  );

  it('small groups leave as null', () => {
    const [small, large, silent] = suppressed.rows;
    expect(small).toMatchObject({
      questionCount: null,
      escalationCount: null,
      wrongFeedbackRate: null,
    });
    expect(large).toMatchObject({
      questionCount: 12,
      escalationCount: 9,
      wrongFeedbackRate: 0.25,
    });
    expect(silent).toMatchObject({
      questionCount: 0,
      escalationCount: 0,
      wrongFeedbackRate: null,
    });
    expect(suppressed.unmapped).toEqual({
      questionCount: 7,
      escalationCount: null,
    });
  });

  it('hides scores held by fewer than five students', () => {
    const { criteria } = suppressed.rows[1];
    expect(criteria[0]).toMatchObject({ failRate: null, meanScore: null });
    expect(criteria[1]).toMatchObject({ failRate: 0.2, meanScore: 0.7 });
    expect(suppressed.outcomes).toEqual([
      {
        code: 'CĐR1',
        description: 'Mô tả',
        meanAttainment: null,
        passRate: null,
      },
      {
        code: 'CĐR2',
        description: 'Mô tả',
        meanAttainment: 0.5,
        passRate: 0.6,
      },
    ]);
  });
});
