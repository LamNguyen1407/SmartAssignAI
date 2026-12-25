// Cờ `Secure` của cookie đăng nhập. Vắng hoặc rỗng thì theo NODE_ENV; laptop chạy HTTP sau Caddy
// với NODE_ENV=production phải đặt `false`, nếu không trình duyệt bỏ cookie.
export function resolveCookieSecure(env: NodeJS.ProcessEnv): boolean {
  const raw = env.COOKIE_SECURE?.trim();
  if (!raw) return env.NODE_ENV === 'production';
  if (raw !== 'true' && raw !== 'false') {
    throw new Error('COOKIE_SECURE phải là true hoặc false');
  }
  return raw === 'true';
}
