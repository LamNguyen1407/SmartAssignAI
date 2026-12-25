import {
  buildQuestionReport,
  ReportMessage,
  sectionKeyOf,
} from './question-report';

const NOW = new Date('2026-12-11T08:00:00.000Z');

const spec = (section: string, sectionNo: string | null = null) => ({
  kind: 'spec',
  section,
  sectionNo,
});
const faq = () => ({ kind: 'faq', section: 'FAQ 1', sectionNo: null });

let nextId = 0;
const message = (extra: Partial<ReportMessage> = {}): ReportMessage => ({
  id: String(++nextId).padStart(24, '0'),
  status: 'answered',
  citations: [],
  ...extra,
});
const build = (messages: ReportMessage[], escalated: string[] = []) =>
  buildQuestionReport({
    assignmentId: 'a1',
    messages,
    escalatedMessageIds: new Set(escalated),
    now: NOW,
  });
const section = (report: ReturnType<typeof build>, key: string) =>
  report.sections.find((s) => s.key === key);

describe('sectionKeyOf', () => {
  it.each([
    [spec('Nhiệm vụ 2', '3.2'), '3.2'],
    [spec('9. Khác', '3.2'), '3.2'],
    [spec('3.2. Nhiệm vụ 2: Tính tiền'), '3.2'],
    [spec('  10 Phụ lục'), '10'],
    [spec('Ví dụ'), 'label:ví dụ'],
    [spec('  VÍ   Dụ '), 'label:ví dụ'],
    [spec('Ví dụ'.normalize('NFD')), 'label:ví dụ'],
  ])('%j has key %s', (citation, key) => {
    expect(sectionKeyOf(citation)?.key).toBe(key);
  });

  // ai-api đặt nhãn này cho đoạn của đề không có đầu mục: số đoạn đổi theo từng phiên bản.
  it('has no key for a numbered passage', () => {
    expect(sectionKeyOf(spec('đoạn 12'))).toBeNull();
    expect(sectionKeyOf(spec(' Đoạn  12 '.normalize('NFD')))).toBeNull();
    expect(sectionKeyOf(spec('đoạn 12', '3.2'))?.key).toBe('3.2');
    expect(sectionKeyOf(spec('Đoạn 12 điểm'))?.key).toBe('label:đoạn 12 điểm');
  });

  it('has no key without a section', () => {
    expect(sectionKeyOf(spec(''))).toBeNull();
    expect(sectionKeyOf(spec('   '))).toBeNull();
  });
});

describe('buildQuestionReport', () => {
  it('counts a message once per section it cites', () => {
    const report = build([
      message({
        citations: [
          spec('3.2. Nhiệm vụ 2'),
          spec('3.2. Nhiệm vụ 2'),
          spec('3.3. Nhiệm vụ 3'),
        ],
      }),
    ]);
    expect(section(report, '3.2').questions).toBe(1);
    expect(section(report, '3.3').questions).toBe(1);
    expect(report.totals.questions).toBe(1);
    expect(report.unsectioned.questions).toBe(0);
  });

  it('counts an escalated answer without citations as unsectioned', () => {
    const m = message({ status: 'not_in_spec' });
    const report = build([m], [m.id]);
    expect(report.unsectioned).toEqual({
      questions: 1,
      escalations: 1,
      rated: 0,
      wrong: 0,
      wrongRate: null,
    });
    expect(report.totals.escalations).toBe(1);
    expect(report.totals.byStatus.not_in_spec).toBe(1);
  });

  it('ignores escalated ids that are not among the messages', () => {
    expect(build([message()], ['gone']).totals.escalations).toBe(0);
  });

  it('computes the wrong rate from rated answers only', () => {
    const cited = (rating?: 'correct' | 'wrong') =>
      message({
        citations: [spec('', '3.2')],
        ...(rating ? { feedback: { rating } } : {}),
      });
    expect(section(build([cited('wrong')]), '3.2')).toMatchObject({
      rated: 1,
      wrong: 1,
      wrongRate: 1,
    });
    expect(section(build([cited('correct')]), '3.2').wrongRate).toBe(0);
    expect(section(build([cited()]), '3.2').wrongRate).toBeNull();
    const mixed = build([cited('wrong'), cited('correct'), cited()]);
    expect(mixed.totals).toMatchObject({ questions: 3, rated: 2, wrong: 1 });
    expect(mixed.totals.wrongRate).toBe(0.5);
  });

  it('counts answers that used a FAQ, and leaves them unsectioned without a spec citation', () => {
    const report = build([
      message({ citations: [faq(), faq()] }),
      message({ citations: [faq(), spec('', '4')] }),
    ]);
    expect(report.totals.answeredByFaq).toBe(2);
    expect(report.unsectioned.questions).toBe(1);
    expect(report.sections.map((s) => s.key)).toEqual(['4']);
  });

  it('counts declined code requests', () => {
    const report = build([
      message({ status: 'declined_code' }),
      message({ status: 'declined_code' }),
      message(),
    ]);
    expect(report.totals.declinedCode).toBe(2);
    expect(report.totals.byStatus).toEqual({
      answered: 1,
      general: 0,
      not_in_spec: 0,
      declined_code: 2,
      out_of_scope: 0,
      low_confidence: 0,
    });
  });

  it('orders sections by number, labels last', () => {
    const report = build([
      message({
        citations: [
          spec('Ví dụ'),
          spec('', '10'),
          spec('', '3.10'),
          spec('', '3.9'),
          spec('', '3'),
          spec('Bảng điểm'),
        ],
      }),
    ]);
    expect(report.sections.map((s) => s.key)).toEqual([
      '3',
      '3.9',
      '3.10',
      '10',
      'label:bảng điểm',
      'label:ví dụ',
    ]);
  });

  it('merges one section over versions and keeps the label of the latest message', () => {
    const older = message({ citations: [spec('3.2. Tên cũ')] });
    const newer = message({ citations: [spec('3.2. Tên mới')] });
    const report = build([newer, older]);
    expect(report.sections).toHaveLength(1);
    expect(report.sections[0]).toMatchObject({
      key: '3.2',
      label: '3.2. Tên mới',
      questions: 2,
    });
  });

  it('puts a citation without any section into unsectioned', () => {
    const report = build([message({ citations: [spec('')] })]);
    expect(report.unsectioned.questions).toBe(1);
    expect(report.sections).toEqual([]);
  });

  it('counts passages of a spec without headings as unsectioned', () => {
    const report = build([message({ citations: [spec('đoạn 12')] })]);
    expect(report.unsectioned.questions).toBe(1);
    expect(report.sections).toEqual([]);
  });

  it('stamps the assignment and the time', () => {
    expect(build([])).toMatchObject({
      assignmentId: 'a1',
      generatedAt: '2026-12-11T08:00:00.000Z',
      totals: { questions: 0, wrongRate: null },
      sections: [],
    });
  });
});
