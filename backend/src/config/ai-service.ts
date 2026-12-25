export interface AiServiceConfig {
  baseUrl: string;
  token: string;
  requestTimeoutMs: number;
  streamIdleTimeoutMs: number;
  draftTimeoutMs: number;
  specMaxBytes: number;
  chatMaxCodeLines: number;
  chatHistoryMaxMessages: number;
  userRefSecret: string;
}

export const AI_SERVICE_CONFIG = 'AI_SERVICE_CONFIG';

const MIN_SECRET_LENGTH = 32;

type Env = Record<string, string | undefined>;

// Đọc cấu hình ai-api một lần. Mọi biến hỏng được gom vào một lỗi chỉ nêu
// tên biến, không bao giờ chép giá trị (có thể là bí mật).
export function resolveAiServiceConfig(
  env: Env = process.env,
): AiServiceConfig {
  const bad: string[] = [];

  const secret = (name: string): string => {
    const value = env[name]?.trim() ?? '';
    if (value.length < MIN_SECRET_LENGTH) bad.push(name);
    return value;
  };

  const int = (name: string, fallback: number, min: number, max?: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (
      !/^\d+$/.test(raw) ||
      !Number.isSafeInteger(value) ||
      value < min ||
      (max !== undefined && value > max)
    ) {
      bad.push(name);
      return fallback;
    }
    return value;
  };

  const config: AiServiceConfig = {
    baseUrl: env.AI_SERVICE_URL?.trim() || 'http://localhost:8100',
    token: secret('AI_SERVICE_TOKEN'),
    requestTimeoutMs: int('AI_REQUEST_TIMEOUT_MS', 10000, 1),
    // Phải lớn hơn ANSWER_DEADLINE_S (90 s) của ai: ai có thể im lặng tới hạn của nó.
    streamIdleTimeoutMs: int('AI_STREAM_IDLE_TIMEOUT_MS', 100000, 1),
    // Phải lớn hơn IMPROVEMENT_DRAFT_DEADLINE_S (60 s) của ai, để ai tự trả 504 có mã.
    draftTimeoutMs: int('AI_DRAFT_TIMEOUT_MS', 75000, 1),
    specMaxBytes: int('SPEC_MAX_BYTES', 10485760, 1),
    chatMaxCodeLines: int('CHAT_MAX_CODE_LINES', 10, 1, 200),
    chatHistoryMaxMessages: int('CHAT_HISTORY_MAX_MESSAGES', 40, 1, 40),
    userRefSecret: secret('USER_REF_SECRET'),
  };

  if (bad.length > 0) {
    throw new Error(`Cấu hình ai-api không hợp lệ: ${bad.join(', ')}`);
  }
  return config;
}
