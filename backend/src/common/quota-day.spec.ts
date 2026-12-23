import { quotaDay } from './quota-day';

describe('quotaDay', () => {
  it.each([
    ['2026-12-11T16:59:00Z', '2026-12-11', '2026-12-11T17:00:00.000Z'],
    ['2026-12-11T17:01:00Z', '2026-12-12', '2026-12-12T17:00:00.000Z'],
    ['2026-12-31T17:00:00Z', '2027-01-01', '2027-01-01T17:00:00.000Z'],
  ])('%s belongs to %s and resets at %s', (now, day, resetAt) => {
    expect(quotaDay(new Date(now))).toEqual({
      day,
      resetAt: new Date(resetAt),
    });
  });
});
