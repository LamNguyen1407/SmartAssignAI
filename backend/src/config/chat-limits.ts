import { Role } from 'src/model/schemas/user.schema';

export interface ChatLimitsConfig {
  dailyQuota: number;
  ipLimitPerMinute: number;
  exemptRoles: Role[];
}

export const CHAT_LIMITS_CONFIG = 'CHAT_LIMITS_CONFIG';

type Env = Record<string, string | undefined>;

// Giới hạn của route hỏi đáp. Mọi biến hỏng được gom vào một lỗi chỉ nêu tên biến.
export function resolveChatLimitsConfig(
  env: Env = process.env,
): ChatLimitsConfig {
  const bad: string[] = [];

  const positiveInt = (name: string, fallback: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1) {
      bad.push(name);
      return fallback;
    }
    return value;
  };

  // Không đặt biến = mặc định; đặt chuỗi rỗng = không ai được miễn.
  const roles = (name: string, fallback: Role[]) => {
    const raw = env[name]?.trim();
    if (raw === undefined) return fallback;
    if (raw === '') return [];
    const values = raw.split(',').map((value) => value.trim() as Role);
    if (values.some((value) => !Object.values(Role).includes(value))) {
      bad.push(name);
    }
    return values;
  };

  const config: ChatLimitsConfig = {
    dailyQuota: positiveInt('CHAT_DAILY_QUOTA', 30),
    ipLimitPerMinute: positiveInt('CHAT_IP_LIMIT_PER_MINUTE', 60),
    exemptRoles: roles('CHAT_QUOTA_EXEMPT_ROLES', [Role.LECTURE, Role.ADMIN]),
  };

  if (bad.length > 0) {
    throw new Error(`Cấu hình giới hạn chat không hợp lệ: ${bad.join(', ')}`);
  }
  return config;
}
