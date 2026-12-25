import { ThrottlerOptions } from '@nestjs/throttler';
import { positiveInt } from './positive-int';

export interface AuthLimitsConfig {
  ipPerMinute: number;
  accountPerMinute: number;
  signupIpPerHour: number;
}

// Giới hạn đăng nhập, đăng ký, đặt lại mật khẩu (C13). Mặc định là bộ số laptop/lab: cả phòng
// chung một IP; máy công khai đặt trần theo IP thấp hơn bằng biến môi trường.
export function resolveAuthLimitsConfig(
  env: Record<string, string | undefined> = process.env,
): AuthLimitsConfig {
  const bad: string[] = [];
  const config: AuthLimitsConfig = {
    ipPerMinute: positiveInt(env, 'AUTH_IP_LIMIT_PER_MINUTE', 120, bad),
    accountPerMinute: positiveInt(
      env,
      'AUTH_ACCOUNT_LIMIT_PER_MINUTE',
      10,
      bad,
    ),
    signupIpPerHour: positiveInt(env, 'SIGNUP_IP_LIMIT_PER_HOUR', 200, bad),
  };
  if (bad.length > 0) {
    throw new Error(
      `Cấu hình giới hạn đăng nhập không hợp lệ: ${bad.join(', ')}`,
    );
  }
  return config;
}

// Mỗi lần gọi là một email tới hộp thư của người khác, nên trần thấp hơn đăng nhập.
const FORGOT_ACCOUNT_PER_HOUR = 5;

// Đăng ký ở `ThrottlerModule` duy nhất của app (`AppModule`). `blockDuration: 0` là cửa sổ trượt:
// lượt cũ nhất hết hạn là có chỗ, người chung IP không bị khoá thêm trọn một `ttl`.
export function authThrottlers(config: AuthLimitsConfig): ThrottlerOptions[] {
  return [
    {
      name: 'auth-ip',
      ttl: 60_000,
      limit: config.ipPerMinute,
      blockDuration: 0,
    },
    { name: 'auth-account', ttl: 60_000, limit: config.accountPerMinute },
    {
      name: 'forgot-account',
      ttl: 3_600_000,
      limit: FORGOT_ACCOUNT_PER_HOUR,
      blockDuration: 0,
    },
    {
      name: 'signup-ip',
      ttl: 3_600_000,
      limit: config.signupIpPerHour,
      blockDuration: 0,
    },
  ];
}
