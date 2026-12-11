import { hmacRef } from 'src/common/hmac-ref';
import { toUserRef } from './user-ref';

describe('toUserRef', () => {
  const userId = '665f00000000000000000a01';
  const secret = 'S'.repeat(32);

  it('equals hmacRef(secret, userId)', () => {
    expect(toUserRef(userId, secret)).toBe(hmacRef(secret, userId));
  });

  it('is deterministic, 32 chars, secret-dependent and does not contain the user id', () => {
    const ref = toUserRef(userId, secret);
    expect(toUserRef(userId, secret)).toBe(ref);
    expect(ref).toMatch(/^[0-9a-f]{32}$/);
    expect(toUserRef(userId, 'X'.repeat(32))).not.toBe(ref);
    expect(ref).not.toContain(userId);
  });
});
