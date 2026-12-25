import { ThrottlerOptions } from '@nestjs/throttler';
import { Role } from 'src/model/schemas/user.schema';
import { positiveInt } from './positive-int';

export interface ChatLimitsConfig {
  dailyQuota: number;
  ipLimitPerMinute: number;
  userLimitPerMinute: number;
  exemptRoles: Role[];
}

export const CHAT_LIMITS_CONFIG = 'CHAT_LIMITS_CONFIG';

type Env = Record<string, string | undefined>;

// Giới hạn của route hỏi đáp. Mọi biến hỏng được gom vào một lỗi chỉ nêu tên biến.
export function resolveChatLimitsConfig(
  env: Env = process.env,
): ChatLimitsConfig {
  const bad: string[] = [];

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
    dailyQuota: positiveInt(env, 'CHAT_DAILY_QUOTA', 30, bad),
    ipLimitPerMinute: positiveInt(env, 'CHAT_IP_LIMIT_PER_MINUTE', 600, bad),
    userLimitPerMinute: positiveInt(env, 'CHAT_USER_LIMIT_PER_MINUTE', 20, bad),
    exemptRoles: roles('CHAT_QUOTA_EXEMPT_ROLES', [Role.LECTURE, Role.ADMIN]),
  };

  if (bad.length > 0) {
    throw new Error(`Cấu hình giới hạn chat không hợp lệ: ${bad.join(', ')}`);
  }
  return config;
}

// Đăng ký ở `ThrottlerModule` duy nhất của app (`AppModule`).
export function chatThrottlers(config: ChatLimitsConfig): ThrottlerOptions[] {
  return [
    { name: 'chat-ip', ttl: 60_000, limit: config.ipLimitPerMinute },
    { name: 'chat-user', ttl: 60_000, limit: config.userLimitPerMinute },
  ];
}
