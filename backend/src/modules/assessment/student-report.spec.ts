import { Assessment } from 'src/model/schemas/assessment.schema';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { toStudentReport } from './student-report';

const DRAFT = readContractJson('browser-contract/assessment-view-draft.json');
const RELEASED = readContractJson(
  'browser-contract/submission-view-released.json',
);

// Bản ghi đã công bố với nội dung của F-M5-2, thêm chỗ giảng viên sửa.
const released = (change: (doc: any) => void = () => undefined) => {
  const doc = structuredClone({
    ...DRAFT,
    status: 'released',
    releasedAt: new Date(RELEASED.report.releasedAt),
  });
  change(doc);
  return doc as Assessment;
};
const criterionOf = (doc: any, code: string) =>
  doc.criteria.find((item: any) => item.code === code);

describe('toStudentReport', () => {
  it('matches the report of browser-contract/submission-view-released.json', () => {
    const report = toStudentReport(released());
    expect(JSON.parse(JSON.stringify(report))).toEqual(RELEASED.report);
  });

  it('holds nothing about hidden tests, levels or case results', () => {
    const report = toStudentReport(
      released((doc) => {
        // Field thêm vào bản ghi sau này không được tự lộ ra.
        for (const item of [
          doc,
          doc.criteria[0],
          doc.outcomes[0],
          doc.suggestions[0],
          ...doc.criteria.flatMap((c: any) => c.evidenceRefs),
        ]) {
          item.addedLater = 'internal';
        }
      }),
    );
    const text = JSON.stringify(report);
    for (const word of [
      '"verdict"',
      '"cases"',
      '"expected"',
      '"input"',
      '"stdout"',
      '"stderr"',
      '"diff"',
      '"log"',
      '"findings"',
      '"hidden-io"',
      '"groupId"',
      '"visibility"',
      '"aiLevel"',
      '"lecturerLevel"',
      '"outcomeThreshold"',
      'addedLater',
      ...DRAFT.evidence.tests.groups[1].cases.map(({ name }) => name),
    ]) {
      expect(text).not.toContain(word);
    }
  });

  it('lists the rule violations field by field', () => {
    const violation = {
      code: 'banned_include',
      file: 'charging.cpp',
      line: 3,
      detail: '<vector>',
    };
    const report = toStudentReport(
      released((doc) => {
        doc.evidence.compile.ok = false;
        doc.evidence.rules.violations = [{ ...violation, note: 'internal' }];
      }),
    );
    expect(report.compileOk).toBe(false);
    expect(report.ruleViolations).toEqual([violation]);
  });

  it.each([
    [{}, 'Nhận xét mẫu của bộ chấm giả.'],
    [{ aiCommentFlag: 'wrong' }, null],
    [{ lecturerComment: 'Của giảng viên' }, 'Của giảng viên'],
    [
      { aiCommentFlag: 'wrong', lecturerComment: 'Của giảng viên' },
      'Của giảng viên',
    ],
  ])('shows for %j the comment %j', (fields, comment) => {
    const report = toStudentReport(
      released((doc) => Object.assign(criterionOf(doc, 'R1'), fields)),
    );
    expect(report.criteria[0].comment).toBe(comment);
  });

  it('uses the score of the lecturer', () => {
    const report = toStudentReport(
      released((doc) => {
        criterionOf(doc, 'T1').lecturerScore = 0.25;
      }),
    );
    expect(report.criteria[2]).toMatchObject({ score: 0.25, passed: false });
  });

  it('drops hidden suggestions and prefers the text of the lecturer', () => {
    const report = toStudentReport(
      released((doc) => {
        doc.suggestions = [
          { aiText: 'a', lecturerText: null, hidden: false },
          { aiText: 'b', lecturerText: null, hidden: true },
          { aiText: 'c', lecturerText: 'c của giảng viên', hidden: false },
        ];
      }),
    );
    expect(report.suggestions).toEqual(['a', 'c của giảng viên']);
  });

  it('says how much code the AI read when it read only a part', () => {
    const report = toStudentReport(
      released((doc) => {
        Object.assign(doc.review, { linesSent: 341, linesTotal: 582 });
      }),
    );
    expect(report.aiCoverage).toEqual({ linesSent: 341, linesTotal: 582 });
  });

  it.each([
    ['all of it was read', { linesSent: 582, linesTotal: 582 }],
    ['the counts are unknown', { linesSent: null, linesTotal: null }],
    ['the record is older', { linesSent: undefined, linesTotal: undefined }],
    [
      'the answer was unusable',
      { status: 'failed', linesSent: 341, linesTotal: 582 },
    ],
  ])('says nothing about the code the AI read when %s', (_, review) => {
    const report = toStudentReport(
      released((doc) => Object.assign(doc.review, review)),
    );
    expect(report).not.toHaveProperty('aiCoverage');
  });

  it('has no overall grade', () => {
    expect(Object.keys(toStudentReport(released())).sort()).toEqual([
      'compileOk',
      'criteria',
      'outcomes',
      'releasedAt',
      'ruleViolations',
      'suggestions',
    ]);
  });
});
