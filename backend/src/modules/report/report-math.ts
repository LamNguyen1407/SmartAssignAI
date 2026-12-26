import { ImprovementDraftRequest } from '../ai/ai-contract';
import { effectiveScore, passedOf } from '../assessment/aggregation';
import {
  compareKeys,
  QuestionReport,
  ReportMessage,
  sectionKeyOf,
} from './question-report';
import {
  BridgeReportView,
  EvidenceRef,
  OutcomeReportInput,
  OutcomeReportView,
  ReportAssessment,
  ReportCriterion,
  ReportCriterionScore,
  ReportSubmission,
} from './report.types';

export type GradedSizes = {
  all: number;
  criteria: Map<string, number>;
  outcomes: Map<string, number>;
};

const BIN_COUNT = 5;
// Bảng nối gộp mục 3.2.1 vào 3.2.
export const SECTION_DEPTH = 2;
// Nhóm nhỏ hơn số này chỉ ra từng người (spec mục 12.4).
export const MIN_GROUP_SIZE = 5;

export function round6(x: number | null): number | null {
  return x === null ? null : Math.round(x * 1e6) / 1e6;
}

const mean = (values: number[]): number | null =>
  values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;

// Chia trên số nguyên: `0.6 / 0.2` ra 2.9999999999999996.
export function binIndex(x: number): number {
  return Math.min(BIN_COUNT - 1, Math.floor(Math.round(x * 1e6) / 200000));
}

const isNewer = (a: ReportSubmission, b: ReportSubmission): boolean => {
  const diff = a.createdAt.getTime() - b.createdAt.getTime();
  return diff === 0 ? a.id > b.id : diff > 0;
};

// Bài mới nhất của mỗi sinh viên, dù bài đó chưa được chấm (M5 D24).
export function selectLatest(subs: ReportSubmission[]): ReportSubmission[] {
  const latest = new Map<string, ReportSubmission>();
  for (const sub of subs) {
    const key = `${sub.source}:${sub.studentRef}`;
    const current = latest.get(key);
    if (!current || isNewer(sub, current)) latest.set(key, sub);
  }
  return [...latest.values()];
}

export function countedOf(
  latest: ReportSubmission[],
  statuses: ReportAssessment['status'][],
): ReportSubmission[] {
  return latest.filter(({ assessment }) =>
    statuses.includes(assessment?.status),
  );
}

// Điểm của một tiêu chí trong một bài; rỗng khi tiêu chí chưa có điểm.
function scoredOf(
  { assessment }: ReportSubmission,
  code: string,
): { stored: ReportCriterionScore; score: number }[] {
  const stored = assessment.criteria.find((c) => c.code === code);
  const score = stored ? effectiveScore(stored) : null;
  return score === null ? [] : [{ stored, score }];
}

// Đạt theo ngưỡng lưu lúc chấm, như trang duyệt bài.
export function criterionStats(
  criterion: ReportCriterion,
  counted: ReportSubmission[],
): {
  assessedCount: number;
  missingCount: number;
  failRate: number | null;
  meanScore: number | null;
  failing: ReportCriterionScore[];
} {
  const assessed = counted.flatMap((sub) => scoredOf(sub, criterion.code));
  const failing = assessed
    .filter(({ stored, score }) => passedOf(score, stored.threshold) === false)
    .map(({ stored }) => stored);
  return {
    assessedCount: assessed.length,
    missingCount: counted.length - assessed.length,
    failRate:
      assessed.length === 0 ? null : round6(failing.length / assessed.length),
    meanScore: round6(mean(assessed.map(({ score }) => score))),
    failing,
  };
}

function issueOf(ref: EvidenceRef): { code: string; label: string } | null {
  if (ref.kind === 'test_group' && ref.passed < ref.total) {
    return {
      code: `test_group:${ref.groupId}`,
      label: `Nhóm test: ${ref.name}`,
    };
  }
  if (ref.kind === 'static_rule' && ref.ok === false) {
    return { code: `static_rule:${ref.rule}`, label: `Luật: ${ref.rule}` };
  }
  return null;
}

export function topIssues(
  failing: ReportCriterionScore[],
  limit = 3,
): { code: string; label: string; count: number }[] {
  const issues = new Map<
    string,
    { code: string; label: string; count: number }
  >();
  for (const ref of failing.flatMap(({ evidenceRefs }) => evidenceRefs)) {
    const issue = issueOf(ref);
    if (!issue) continue;
    const count = (issues.get(issue.code)?.count ?? 0) + 1;
    issues.set(issue.code, { ...issue, count });
  }
  return [...issues.values()]
    .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1))
    .slice(0, limit);
}

function attainedOf(
  { assessment }: ReportSubmission,
  level: ReportAssessment['outcomes'][number]['level'],
  code: string,
): ReportAssessment['outcomes'] {
  return assessment.outcomes.filter(
    (o) => o.level === level && o.code === code && o.attainment !== null,
  );
}

// Mức đạt và cờ `met` lấy nguyên như M5 đã lưu, không so lại với ngưỡng hiện tại.
function outcomeStats(
  counted: ReportSubmission[],
  level: ReportAssessment['outcomes'][number]['level'],
  code: string,
) {
  const rows = counted.flatMap((sub) => attainedOf(sub, level, code));
  const attainments = rows.map(({ attainment }) => attainment);
  return {
    attainments,
    stats: {
      submissionCount: rows.length,
      meanAttainment: round6(mean(attainments)),
      passRate: round6(mean(rows.map(({ met }) => (met === true ? 1 : 0)))),
    },
  };
}

export function buildOutcomeReport(
  input: OutcomeReportInput,
): OutcomeReportView {
  const latest = selectLatest(input.submissions);
  const counted = countedOf(latest, input.statuses);
  const courseDescriptions = new Map(
    input.courseOutcomes.map(({ code, description }) => [code, description]),
  );
  const courseCodes = new Set(
    input.outcomes.flatMap(({ courseOutcomeCodes }) => courseOutcomeCodes),
  );
  return {
    assignmentId: input.assignmentId,
    generatedAt: input.now.toISOString(),
    basis: {
      statuses: input.statuses,
      includesDrafts: input.statuses.includes('draft'),
      studentCount: counted.length,
      pendingCount: latest.length - counted.length,
    },
    outcomeThreshold: input.outcomeThreshold,
    outcomes: input.outcomes.map(
      ({ code, description, courseOutcomeCodes }) => {
        const { attainments, stats } = outcomeStats(
          counted,
          'assignment',
          code,
        );
        const distribution = Array<number>(BIN_COUNT).fill(0);
        for (const attainment of attainments) {
          distribution[binIndex(attainment)] += 1;
        }
        return {
          code,
          description,
          courseOutcomeCodes,
          ...stats,
          distribution,
        };
      },
    ),
    courseOutcomes: [...courseCodes].map((code) => ({
      code,
      description: courseDescriptions.get(code) ?? '',
      ...outcomeStats(counted, 'course', code).stats,
    })),
    criteria: input.criteria.map((criterion) => {
      const { failing, ...stats } = criterionStats(criterion, counted);
      const { code, title, evidence, outcomeCodes, threshold } = criterion;
      return {
        code,
        title,
        evidence,
        outcomeCodes,
        threshold,
        ...stats,
        topIssues: topIssues(failing),
      };
    }),
  };
}

// Người vừa tự nộp vừa có bài trong tệp nộp cả lớp mang hai mã không nối được với nhau, nên chỉ
// chắc có bằng số người của đường nộp đông hơn.
function fewestPeople(subs: ReportSubmission[]): number {
  const perSource = new Map<string, number>();
  for (const { source } of subs) {
    perSource.set(source, (perSource.get(source) ?? 0) + 1);
  }
  return Math.max(0, ...perSource.values());
}

// Số sinh viên chắc chắn có trong mỗi con số điểm, để che nhóm nhỏ; chỉ dùng trong server.
export function gradedSizes({
  submissions,
  statuses,
  criteria,
  outcomes,
}: Pick<
  OutcomeReportInput,
  'submissions' | 'statuses' | 'criteria' | 'outcomes'
>): GradedSizes {
  const counted = countedOf(selectLatest(submissions), statuses);
  return {
    all: fewestPeople(counted),
    criteria: new Map(
      criteria.map(({ code }) => [
        code,
        fewestPeople(counted.filter((sub) => scoredOf(sub, code).length > 0)),
      ]),
    ),
    outcomes: new Map(
      outcomes.map(({ code }) => [
        code,
        fewestPeople(
          counted.filter(
            (sub) => attainedOf(sub, 'assignment', code).length > 0,
          ),
        ),
      ]),
    ),
  };
}

export function sectionKey(no: string, depth = SECTION_DEPTH): string | null {
  return /^\d+(\.\d+)*$/.test(no)
    ? no.split('.').slice(0, depth).join('.')
    : null;
}

// Đọc mọi cấp của đường dẫn: mục chỉ có tiêu đề, không có chữ riêng, không có hàng của nó trong dàn ý.
export function outlineTitles(
  outline: { sectionPath: string[] }[],
): Map<string, string> {
  const titles = new Map<string, string>();
  for (const heading of outline.flatMap(({ sectionPath }) => sectionPath)) {
    const number = /^(\d+(?:\.\d+)*)\.?\s/.exec(heading)?.[1];
    if (number && !titles.has(number)) titles.set(number, heading);
  }
  return titles;
}

// Đưa trích dẫn đề về khoá của bảng nối trước khi đếm, để một tin trích 3.2 và 3.2.1 chỉ tính một lần.
export function rollUpCitations(
  messages: ReportMessage[],
  depth: number,
): ReportMessage[] {
  return messages.map((message) => ({
    ...message,
    citations: message.citations.flatMap((citation) => {
      if (citation.kind !== 'spec') return [citation];
      const section = sectionKeyOf(citation);
      const key = section && sectionKey(section.key, depth);
      return key ? [{ ...citation, sectionNo: key }] : [];
    }),
  }));
}

export type GroupSizes = { askers: number; escalators: number; raters: number };

// Số sinh viên khác nhau của mỗi nhóm trong bảng nối; chỉ dùng trong server. Nhận tin đã cuộn mục.
// Tin không có trong `askerOf` không phải của sinh viên.
export function groupSizes(
  messages: ReportMessage[],
  escalatedMessageIds: Set<string>,
  askerOf: Map<string, string>,
): {
  sections: Map<string, GroupSizes>;
  unmapped: GroupSizes;
  codeAskers: number;
} {
  const people = (group: ReportMessage[]) =>
    new Set(group.map(({ id }) => askerOf.get(id)).filter(Boolean)).size;
  const sizesOf = (group: ReportMessage[]): GroupSizes => ({
    askers: people(group),
    escalators: people(group.filter(({ id }) => escalatedMessageIds.has(id))),
    raters: people(group.filter(({ feedback }) => feedback)),
  });

  const sections = new Map<string, ReportMessage[]>();
  const unmapped: ReportMessage[] = [];
  for (const message of messages) {
    const keys = new Set(
      message.citations
        .filter(({ kind }) => kind === 'spec')
        .map(({ sectionNo }) => sectionNo),
    );
    if (keys.size === 0) unmapped.push(message);
    for (const key of keys) {
      const group = sections.get(key) ?? [];
      group.push(message);
      sections.set(key, group);
    }
  }
  return {
    sections: new Map(
      [...sections].map(([key, group]) => [key, sizesOf(group)]),
    ),
    unmapped: sizesOf(unmapped),
    codeAskers: people(
      messages.filter(({ status }) => status === 'declined_code'),
    ),
  };
}

export function buildBridgeReport(input: {
  assignmentId: string;
  now: Date;
  depth: number;
  titles: Map<string, string>;
  questions: QuestionReport;
  codeAskers: number;
  criteria: ReportCriterion[];
  counted: ReportSubmission[];
}): BridgeReportView {
  const questionsOf = new Map(
    input.questions.sections.map((section) => [section.key, section]),
  );
  const criteriaOf = new Map<string, BridgeReportView['rows'][0]['criteria']>();
  for (const criterion of input.criteria) {
    const { code, title } = criterion;
    const { failRate, meanScore } = criterionStats(criterion, input.counted);
    const keys = new Set(
      criterion.specSections.map((no) => sectionKey(no, input.depth)),
    );
    for (const key of keys) {
      criteriaOf.set(key, [
        ...(criteriaOf.get(key) ?? []),
        { code, title, failRate, meanScore },
      ]);
    }
  }
  const { totals, unsectioned } = input.questions;
  const hidesCodeAskers =
    input.codeAskers > 0 && input.codeAskers < MIN_GROUP_SIZE;
  return {
    assignmentId: input.assignmentId,
    generatedAt: input.now.toISOString(),
    sectionDepth: input.depth,
    rows: [...new Set([...questionsOf.keys(), ...criteriaOf.keys()])]
      .sort(compareKeys)
      .map((section) => {
        const stats = questionsOf.get(section);
        return {
          section,
          title: input.titles.get(section) ?? null,
          questionCount: stats?.questions ?? 0,
          escalationCount: stats?.escalations ?? 0,
          wrongFeedbackRate: round6(stats?.wrongRate ?? null),
          criteria: criteriaOf.get(section) ?? [],
        };
      }),
    unmapped: {
      questionCount: unsectioned.questions,
      escalationCount: unsectioned.escalations,
    },
    codeRequestCount: hidesCodeAskers ? null : totals.declinedCode,
  };
}

// Che số của nhóm 1–4 sinh viên trước khi bảng ra khỏi máy (P51); số 0 không chỉ ra ai nên giữ.
export function suppressSmallGroups(
  view: BridgeReportView,
  groups: ReturnType<typeof groupSizes>,
  graded: GradedSizes,
  outcomes: OutcomeReportView,
): Pick<ImprovementDraftRequest, 'rows' | 'unmapped' | 'outcomes'> {
  const countOf = (count: number, people = 0) =>
    people > 0 && people < MIN_GROUP_SIZE ? null : count;
  const isLarge = (sizes: Map<string, number>, code: string) =>
    (sizes.get(code) ?? 0) >= MIN_GROUP_SIZE;
  return {
    rows: view.rows.map((row) => {
      const sizes = groups.sections.get(row.section);
      return {
        section: row.section,
        title: row.title,
        questionCount: countOf(row.questionCount, sizes?.askers),
        escalationCount: countOf(row.escalationCount, sizes?.escalators),
        wrongFeedbackRate:
          (sizes?.raters ?? 0) < MIN_GROUP_SIZE ? null : row.wrongFeedbackRate,
        criteria: row.criteria.map(({ code, title, failRate, meanScore }) => ({
          code,
          title,
          failRate: isLarge(graded.criteria, code) ? failRate : null,
          meanScore: isLarge(graded.criteria, code) ? meanScore : null,
        })),
      };
    }),
    unmapped: {
      questionCount: countOf(
        view.unmapped.questionCount,
        groups.unmapped.askers,
      ),
      escalationCount: countOf(
        view.unmapped.escalationCount,
        groups.unmapped.escalators,
      ),
    },
    outcomes: outcomes.outcomes.map((outcome) => {
      const large = isLarge(graded.outcomes, outcome.code);
      return {
        code: outcome.code,
        description: outcome.description,
        meanAttainment: large ? outcome.meanAttainment : null,
        passRate: large ? outcome.passRate : null,
      };
    }),
  };
}
