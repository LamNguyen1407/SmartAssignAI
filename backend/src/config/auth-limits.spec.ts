import { authThrottlers, resolveAuthLimitsConfig } from './auth-limits';

describe('resolveAuthLimitsConfig', () => {
  it('uses the laptop and lab defaults', () => {
    expect(resolveAuthLimitsConfig({})).toEqual({
      ipPerMinute: 120,
      accountPerMinute: 10,
      signupIpPerHour: 200,
    });
  });

  it('reads the three variables', () => {
    expect(
      resolveAuthLimitsConfig({
        AUTH_IP_LIMIT_PER_MINUTE: '30',
        AUTH_ACCOUNT_LIMIT_PER_MINUTE: '5',
        SIGNUP_IP_LIMIT_PER_HOUR: '31',
      }),
    ).toEqual({ ipPerMinute: 30, accountPerMinute: 5, signupIpPerHour: 31 });
  });

  it.each([
    'AUTH_IP_LIMIT_PER_MINUTE',
    'AUTH_ACCOUNT_LIMIT_PER_MINUTE',
    'SIGNUP_IP_LIMIT_PER_HOUR',
  ])('names %s when it is broken', (name) => {
    expect(() => resolveAuthLimitsConfig({ [name]: '0' })).toThrow(name);
    expect(() => resolveAuthLimitsConfig({ [name]: 'abc' })).toThrow(name);
  });

  it('counts sign-ups and reset mails by the hour and the rest by the minute', () => {
    expect(authThrottlers(resolveAuthLimitsConfig({}))).toEqual([
      { name: 'auth-ip', ttl: 60_000, limit: 120, blockDuration: 0 },
      { name: 'auth-account', ttl: 60_000, limit: 10 },
      { name: 'forgot-account', ttl: 3_600_000, limit: 5, blockDuration: 0 },
      { name: 'signup-ip', ttl: 3_600_000, limit: 200, blockDuration: 0 },
    ]);
  });
});
