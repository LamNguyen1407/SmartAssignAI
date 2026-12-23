export interface AssessmentConfig {
  submissionViewMaxBytes: number;
  maxSubmissions: number;
  // Zip bài nộp cả lớp.
  bulkMaxBytes: number;
  bulkMaxEntries: number;
  bulkMaxUncompressedBytes: number;
  bulkMaxStudents: number;
  bulkMaxFileBytes: number;
}

export const ASSESSMENT_CONFIG = 'ASSESSMENT_CONFIG';

// busboy coi file đúng bằng giới hạn là vượt, nên cộng 1.
export function bulkUploadLimits(
  config: Pick<AssessmentConfig, 'bulkMaxBytes'>,
) {
  return {
    fileSize: config.bulkMaxBytes + 1,
    files: 1,
    fields: 1,
    fieldSize: 64,
  };
}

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
    bulkMaxBytes: positiveInt('BULK_MAX_BYTES', 20971520),
    bulkMaxEntries: positiveInt('BULK_MAX_ENTRIES', 2000),
    bulkMaxUncompressedBytes: positiveInt(
      'BULK_MAX_UNCOMPRESSED_BYTES',
      52428800,
    ),
    bulkMaxStudents: positiveInt('BULK_MAX_STUDENTS', 200),
    bulkMaxFileBytes: positiveInt('BULK_MAX_FILE_BYTES', 262144),
  };

  if (bad.length > 0) {
    throw new Error(`Cấu hình đánh giá không hợp lệ: ${bad.join(', ')}`);
  }
  return config;
}
