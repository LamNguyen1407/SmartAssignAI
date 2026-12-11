import { createHmac } from 'crypto';
import { hmacRef } from './hmac-ref';

describe('hmacRef', () => {
  it('is the first 32 hex characters of HMAC-SHA256', () => {
    const expected = createHmac('sha256', 's')
      .update('v')
      .digest('hex')
      .slice(0, 32);
    expect(hmacRef('s', 'v')).toBe(expected);
    expect(hmacRef('s', 'v')).toMatch(/^[0-9a-f]{32}$/);
  });

  it('differs by secret and by value', () => {
    expect(hmacRef('s1', 'v')).not.toBe(hmacRef('s2', 'v'));
    expect(hmacRef('s', 'v1')).not.toBe(hmacRef('s', 'v2'));
  });
});
