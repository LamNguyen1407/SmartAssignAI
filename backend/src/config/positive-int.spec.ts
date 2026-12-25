import { positiveInt } from './positive-int';

describe('positiveInt', () => {
  const read = (value: string | undefined, opts = {}) => {
    const bad: string[] = [];
    return [positiveInt({ X: value }, 'X', 7, bad, opts), bad];
  };

  it('gives the fallback when the variable is absent or blank', () => {
    expect(read(undefined)).toEqual([7, []]);
    expect(read('  ')).toEqual([7, []]);
  });

  it('reads a trimmed whole number', () => {
    expect(read(' 12 ')).toEqual([12, []]);
  });

  it.each(['0', '-1', '1.5', '1e3', 'abc', '99999999999999999999'])(
    'reports the name for %s',
    (value) => {
      expect(read(value)).toEqual([7, ['X']]);
    },
  );

  it('respects min and max', () => {
    expect(read('0', { min: 0 })).toEqual([0, []]);
    expect(read('40', { max: 40 })).toEqual([40, []]);
    expect(read('41', { max: 40 })).toEqual([7, ['X']]);
  });
});
