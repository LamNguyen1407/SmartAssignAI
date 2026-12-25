import { resolveCookieSecure } from './cookie';

describe('resolveCookieSecure', () => {
  it.each<[NodeJS.ProcessEnv, boolean]>([
    [{}, false],
    [{ NODE_ENV: 'production' }, true],
    // Compose truyền biến chưa đặt thành chuỗi rỗng.
    [{ NODE_ENV: 'production', COOKIE_SECURE: '' }, true],
    [{ NODE_ENV: 'production', COOKIE_SECURE: 'false' }, false],
    [{ COOKIE_SECURE: 'true' }, true],
  ])('%j gives %s', (env, secure) => {
    expect(resolveCookieSecure(env)).toBe(secure);
  });

  it.each(['yes', '1', 'TRUE'])(
    'rejects unknown COOKIE_SECURE values: %s',
    (value) => {
      expect(() => resolveCookieSecure({ COOKIE_SECURE: value })).toThrow(
        /COOKIE_SECURE/,
      );
    },
  );
});
