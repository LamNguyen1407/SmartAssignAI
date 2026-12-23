export interface SelfCheckConfig {
  studentRefSecret: string;
  dailyQuota: number;
  submitFileMaxBytes: number;
}

export const SELF_CHECK_CONFIG = 'SELF_CHECK_CONFIG';

const MIN_SECRET_LENGTH = 32;

type Env = Record<string, string | undefined>;

// Cấu hình bài nộp tự kiểm tra. Mọi biến hỏng được gom vào một lỗi chỉ nêu tên biến.
export function resolveSelfCheckConfig(
  env: Env = process.env,
): SelfCheckConfig {
  const bad: string[] = [];

  const secret = (name: string): string => {
    const value = env[name]?.trim() ?? '';
    if (value.length < MIN_SECRET_LENGTH) bad.push(name);
    return value;
  };

  const positiveInt = (name: string, fallback: number, max: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < 1 || value > max) bad.push(name);
    return value;
  };

  const config: SelfCheckConfig = {
    studentRefSecret: secret('STUDENT_REF_SECRET'),
    dailyQuota: positiveInt('SELF_CHECK_DAILY_QUOTA', 10, 1000),
    // Trần là `size` lớn nhất ai-api nhận cho một file (C2).
    submitFileMaxBytes: positiveInt('SUBMIT_FILE_MAX_BYTES', 262144, 10485760),
  };

  if (bad.length > 0) {
    throw new Error(`Cấu hình bài nộp không hợp lệ: ${bad.join(', ')}`);
  }
  return config;
}
