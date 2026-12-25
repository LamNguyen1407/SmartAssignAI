import { Role } from 'src/model/schemas/user.schema';
import { resolveChatLimitsConfig } from './chat-limits';

describe('resolveChatLimitsConfig', () => {
  it('uses the documented defaults', () => {
    expect(resolveChatLimitsConfig({})).toEqual({
      dailyQuota: 30,
      ipLimitPerMinute: 600,
      userLimitPerMinute: 20,
      exemptRoles: [Role.LECTURE, Role.ADMIN],
    });
  });

  it('reads the four variables', () => {
    expect(
      resolveChatLimitsConfig({
        CHAT_DAILY_QUOTA: '5',
        CHAT_IP_LIMIT_PER_MINUTE: ' 7 ',
        CHAT_USER_LIMIT_PER_MINUTE: '3',
        CHAT_QUOTA_EXEMPT_ROLES: 'admin',
      }),
    ).toEqual({
      dailyQuota: 5,
      ipLimitPerMinute: 7,
      userLimitPerMinute: 3,
      exemptRoles: [Role.ADMIN],
    });
  });

  it('trims the roles and treats a blank value as nobody exempt', () => {
    const roles = (value: string) =>
      resolveChatLimitsConfig({ CHAT_QUOTA_EXEMPT_ROLES: value }).exemptRoles;
    expect(roles('lecture, admin')).toEqual([Role.LECTURE, Role.ADMIN]);
    expect(roles(' ')).toEqual([]);
  });

  it('names CHAT_USER_LIMIT_PER_MINUTE when it is zero', () => {
    expect(() =>
      resolveChatLimitsConfig({ CHAT_USER_LIMIT_PER_MINUTE: '0' }),
    ).toThrow('CHAT_USER_LIMIT_PER_MINUTE');
  });

  it('names every broken variable and no value', () => {
    expect.assertions(4);
    try {
      resolveChatLimitsConfig({
        CHAT_DAILY_QUOTA: '0',
        CHAT_IP_LIMIT_PER_MINUTE: '1.5',
        CHAT_QUOTA_EXEMPT_ROLES: 'teacher',
      });
    } catch (e) {
      expect(e.message).toContain('CHAT_DAILY_QUOTA');
      expect(e.message).toContain('CHAT_IP_LIMIT_PER_MINUTE');
      expect(e.message).toContain('CHAT_QUOTA_EXEMPT_ROLES');
      expect(e.message).not.toMatch(/teacher|1\.5|0/);
    }
  });
});
