export interface AssessmentConfig {
  submissionViewMaxBytes: number;
  maxSubmissions: number;
}

export const ASSESSMENT_CONFIG = 'ASSESSMENT_CONFIG';

type Env = Record<string, string | undefined>;

// Cấu hình chế độ đánh giá. Mọi biến hỏng được gom vào một lỗi chỉ nêu tên biến.
export function resolveAssessmentConfig(
  env: Env = process.env,
): AssessmentConfig {
  const bad: string[] = [];

  const positiveInt = (
    name: string,
    fallback: number,
    max = Number.MAX_SAFE_INTEGER,
  ) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < 1 || value > max) bad.push(name);
    return value;
  };

  const config: AssessmentConfig = {
    submissionViewMaxBytes: positiveInt('SUBMISSION_VIEW_MAX_BYTES', 1048576),
    maxSubmissions: positiveInt('ASSESSMENT_MAX_SUBMISSIONS', 5, 100),
  };

  if (bad.length > 0) {
    throw new Error(`Cấu hình đánh giá không hợp lệ: ${bad.join(', ')}`);
  }
  return config;
}
