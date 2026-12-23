// Bước S6 (spec mục 11.2). Bản Python ở ai-worker tính lần đầu, bản này tính lại khi giảng viên
// sửa điểm; cả hai cùng đạt `aggregation-cases.json`.

// Bù sai số dấu phẩy động khi so với ngưỡng (H5).
export const EPSILON = 1e-9;
const MAX_LEVEL = 3;

export interface OutcomeRow {
  level: 'assignment' | 'course';
  code: string;
  description: string;
  attainment: number | null; // null: không có tiêu chí nào có điểm
  met: boolean | null;
}

export function levelToScore(level: 0 | 1 | 2 | 3): number {
  return level / MAX_LEVEL;
}

export function effectiveScore(criterion: {
  score: number | null;
  lecturerScore: number | null;
  lecturerLevel: number | null;
}): number | null {
  if (criterion.lecturerLevel !== null) {
    return criterion.lecturerLevel / MAX_LEVEL;
  }
  return criterion.lecturerScore ?? criterion.score;
}

export function passedOf(
  score: number | null,
  threshold: number,
): boolean | null {
  return score === null ? null : score >= threshold - EPSILON;
}

// Trung bình có trọng số của các mục có điểm; không mục nào thì null.
function weightedMean(
  items: { weight: number; score: number | null }[],
): number | null {
  const scored = items.filter(({ score }) => score !== null);
  if (scored.length === 0) return null;
  const total = scored.reduce((sum, { weight }) => sum + weight, 0);
  return (
    scored.reduce((sum, { weight, score }) => sum + weight * score, 0) / total
  );
}

export function aggregateOutcomes(
  criteria: {
    weight: number;
    outcomeCodes: string[];
    effectiveScore: number | null;
  }[],
  outcomes: {
    code: string;
    description: string;
    courseOutcomeCodes: string[];
  }[],
  threshold: number,
  courseDescriptions: Record<string, string>,
): OutcomeRow[] {
  const row = (
    level: OutcomeRow['level'],
    code: string,
    description: string,
    attainment: number | null,
  ): OutcomeRow => ({
    level,
    code,
    description,
    attainment,
    met: passedOf(attainment, threshold),
  });

  const assignmentRows = outcomes.map(({ code, description }) =>
    row(
      'assignment',
      code,
      description,
      weightedMean(
        criteria
          .filter(({ outcomeCodes }) => outcomeCodes.includes(code))
          .map(({ weight, effectiveScore: score }) => ({ weight, score })),
      ),
    ),
  );

  // Mã do người dùng đặt, có thể trùng tên thuộc tính sẵn có của object.
  const descriptions = new Map(Object.entries(courseDescriptions));
  const courseCodes = new Set(outcomes.flatMap((o) => o.courseOutcomeCodes));
  const courseRows = [...courseCodes].map((code) =>
    row(
      'course',
      code,
      descriptions.get(code) ?? '',
      weightedMean(
        assignmentRows
          .filter((_, i) => outcomes[i].courseOutcomeCodes.includes(code))
          .map(({ attainment }) => ({ weight: 1, score: attainment })),
      ),
    ),
  );
  return [...assignmentRows, ...courseRows];
}
