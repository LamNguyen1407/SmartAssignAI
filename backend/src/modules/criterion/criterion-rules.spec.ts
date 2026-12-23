import { validateCriterionShape } from './criterion-rules';

const LEVELS = ['Chưa có', 'Một phần', 'Khá', 'Tốt'];
const GROUP = '65f0c0ffee000000000c0001';
const OTHER_GROUP = '65f0c0ffee000000000c0002';

const review = (extra: object = {}) => ({
  evidence: 'review' as const,
  levels: LEVELS,
  outcomeCodes: ['CĐR1'],
  config: {},
  ...extra,
});
const tests = (config: object, levels: string[] = []) => ({
  evidence: 'tests' as const,
  levels,
  outcomeCodes: ['CĐR1'],
  config: config as Record<string, unknown>,
});
const rules = (...list: unknown[]) => ({
  evidence: 'static' as const,
  levels: [] as string[],
  outcomeCodes: ['CĐR1'],
  config: { rules: list } as Record<string, unknown>,
});

describe('validateCriterionShape', () => {
  it.each([
    ['review with 4 levels', review()],
    ['tests with one group', tests({ groups: [GROUP] })],
    [
      'static with every kind of rule',
      rules(
        { kind: 'sanitizer_clean' },
        { kind: 'cppcheck_no_errors' },
        { kind: 'max_cyclomatic', max: 1 },
        { kind: 'max_cyclomatic', max: 100 },
      ),
    ],
    [
      'two test groups and two outcomes',
      {
        ...tests({ groups: [GROUP, OTHER_GROUP] }),
        outcomeCodes: ['CĐR1', 'CĐR2'],
      },
    ],
  ])('accepts %s', (_, input) => {
    expect(validateCriterionShape(input)).toBeNull();
  });

  it.each([
    ['review with 3 levels', review({ levels: LEVELS.slice(1) })],
    ['review with 5 levels', review({ levels: [...LEVELS, 'x'] })],
    ['tests with levels', tests({ groups: [GROUP] }, LEVELS)],
    [
      'static with levels',
      { ...rules({ kind: 'sanitizer_clean' }), levels: LEVELS },
    ],
  ])('answers invalid_levels to %s', (_, input) => {
    expect(validateCriterionShape(input)).toEqual({ code: 'invalid_levels' });
  });

  it.each([
    ['review with a config', review({ config: { groups: [GROUP] } })],
    ['tests without groups', tests({})],
    ['tests with an empty list', tests({ groups: [] })],
    ['tests with a list that is a string', tests({ groups: GROUP })],
    ['tests with a bad id', tests({ groups: [GROUP, 'g1'] })],
    ['tests with an id that is not a string', tests({ groups: [12] })],
    ['tests with an unknown key', tests({ groups: [GROUP], x: 1 })],
    ['static without rules', { ...rules(), config: {} }],
    ['static with an empty list', rules()],
    ['static with an unknown kind', rules({ kind: 'clang_tidy' })],
    ['a kind inherited from Object', rules({ kind: 'toString' })],
    ['a rule that is not an object', rules('sanitizer_clean')],
    ['a null rule', rules(null)],
    ['max_cyclomatic without max', rules({ kind: 'max_cyclomatic' })],
    ['max 0', rules({ kind: 'max_cyclomatic', max: 0 })],
    ['max 101', rules({ kind: 'max_cyclomatic', max: 101 })],
    ['max 1.5', rules({ kind: 'max_cyclomatic', max: 1.5 })],
    ['max as a string', rules({ kind: 'max_cyclomatic', max: '10' })],
    ['an unknown key in a rule', rules({ kind: 'cppcheck_no_errors', x: 1 })],
    ['one bad rule among good ones', rules({ kind: 'sanitizer_clean' }, {})],
    [
      'an unknown key next to rules',
      {
        ...rules(),
        config: { rules: [{ kind: 'sanitizer_clean' }], x: 1 },
      },
    ],
    [
      'a repeated test group',
      tests({ groups: [GROUP, OTHER_GROUP, GROUP.toUpperCase()] }),
    ],
    [
      'a repeated rule',
      rules({ kind: 'sanitizer_clean' }, { kind: 'sanitizer_clean' }),
    ],
    [
      'a repeated max_cyclomatic with its keys in another order',
      rules(
        { kind: 'max_cyclomatic', max: 10 },
        { max: 10, kind: 'max_cyclomatic' },
      ),
    ],
    ['a repeated outcome', review({ outcomeCodes: ['CĐR1', 'CĐR1'] })],
  ])('answers invalid_config to %s', (_, input) => {
    expect(validateCriterionShape(input)).toEqual({ code: 'invalid_config' });
  });
});
