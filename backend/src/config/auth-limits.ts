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

// Đăng ký ở `ThrottlerModule` duy nhất của app (`AppModule`).
export function authThrottlers(config: AuthLimitsConfig): ThrottlerOptions[] {
  return [
    { name: 'auth-ip', ttl: 60_000, limit: config.ipPerMinute },
    { name: 'auth-account', ttl: 60_000, limit: config.accountPerMinute },
    { name: 'signup-ip', ttl: 3_600_000, limit: config.signupIpPerHour },
  ];
}
