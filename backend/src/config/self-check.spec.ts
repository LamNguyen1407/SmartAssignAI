import { resolveSelfCheckConfig } from './self-check';

const SECRET = 'S'.repeat(32);

const messageOf = (env: Record<string, string>): string => {
  try {
    resolveSelfCheckConfig(env);
  } catch (error) {
    return error.message;
  }
  throw new Error('resolveSelfCheckConfig không ném lỗi');
};

describe('resolveSelfCheckConfig', () => {
  it('uses the documented defaults', () => {
    expect(resolveSelfCheckConfig({ STUDENT_REF_SECRET: SECRET })).toEqual({
      studentRefSecret: SECRET,
      dailyQuota: 10,
      submitFileMaxBytes: 262144,
    });
  });

  it('reads the three variables', () => {
    expect(
      resolveSelfCheckConfig({
        STUDENT_REF_SECRET: ` ${SECRET} `,
        SELF_CHECK_DAILY_QUOTA: '1000',
        SUBMIT_FILE_MAX_BYTES: '10485760',
      }),
    ).toEqual({
      studentRefSecret: SECRET,
      dailyQuota: 1000,
      submitFileMaxBytes: 10485760,
    });
  });

  it.each([{}, { STUDENT_REF_SECRET: 'z'.repeat(31) }])(
    'refuses a missing or short secret without showing it',
    (env) => {
      const message = messageOf(env);
      expect(message).toContain('STUDENT_REF_SECRET');
      expect(message).not.toContain('zzz');
    },
  );

  it.each([
    ['SELF_CHECK_DAILY_QUOTA', '0'],
    ['SELF_CHECK_DAILY_QUOTA', 'abc'],
    ['SELF_CHECK_DAILY_QUOTA', '1001'],
    ['SUBMIT_FILE_MAX_BYTES', '0'],
    ['SUBMIT_FILE_MAX_BYTES', '10485761'],
  ])('refuses %s=%s', (name, value) => {
    expect(messageOf({ STUDENT_REF_SECRET: SECRET, [name]: value })).toContain(
      name,
    );
  });

  it('names every broken variable in one error', () => {
    const message = messageOf({
      STUDENT_REF_SECRET: 'short',
      SELF_CHECK_DAILY_QUOTA: 'abc',
    });
    expect(message).toContain('STUDENT_REF_SECRET');
    expect(message).toContain('SELF_CHECK_DAILY_QUOTA');
    expect(message).not.toMatch(/short|abc/);
  });
});
