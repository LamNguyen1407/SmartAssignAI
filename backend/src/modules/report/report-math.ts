import { effectiveScore, passedOf } from '../assessment/aggregation';
import {
  EvidenceRef,
  OutcomeReportInput,
  OutcomeReportView,
  ReportAssessment,
  ReportCriterion,
  ReportCriterionScore,
  ReportSubmission,
} from './report.types';

const BIN_COUNT = 5;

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
  const assessed = counted.flatMap(({ assessment }) => {
    const stored = assessment.criteria.find(
      ({ code }) => code === criterion.code,
    );
    const score = stored ? effectiveScore(stored) : null;
    return score === null ? [] : [{ stored, score }];
  });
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

// Mức đạt và cờ `met` lấy nguyên như M5 đã lưu, không so lại với ngưỡng hiện tại.
function outcomeStats(
  counted: ReportSubmission[],
  level: ReportAssessment['outcomes'][number]['level'],
  code: string,
) {
  const rows = counted
    .map(({ assessment }) =>
      assessment.outcomes.find((o) => o.level === level && o.code === code),
    )
    .filter((row) => row && row.attainment !== null);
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
  const counted = latest.filter(({ assessment }) =>
    input.statuses.includes(assessment?.status),
  );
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
