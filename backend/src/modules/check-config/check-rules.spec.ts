import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { validateRules, validateSubmitFiles } from './check-rules';

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error.getResponse?.().code ?? error;
  }
  return null;
};

describe('validateSubmitFiles', () => {
  it('accepts zero to ten distinct C++ file names', () => {
    expect(validateSubmitFiles(['charging.cpp'])).toEqual(['charging.cpp']);
    expect(validateSubmitFiles([])).toEqual([]);
    const ten = Array.from({ length: 10 }, (_, i) => `f${i}.hpp`);
    expect(validateSubmitFiles(ten)).toEqual(ten);
  });

  it.each([
    [['a.exe']],
    [['../a.cpp']],
    [['a b.cpp']],
    [['a.cpp', 'a.cpp']],
    [Array.from({ length: 11 }, (_, i) => `f${i}.cpp`)],
  ])('rejects %j', (files) => {
    expect(codeOf(() => validateSubmitFiles(files))).toBe(
      'invalid_submit_files',
    );
  });
});

describe('validateRules', () => {
  const rules = (allowedIncludes: string[], bannedPatterns: string[] = []) => ({
    allowedIncludes,
    bannedPatterns,
  });

  it('accepts the rules of assessment-request.json, empty rules and an identifier', () => {
    const contract = readContractJson(
      'ai-contract/assessment-request.json',
    ).rules;
    expect(validateRules(contract)).toEqual(contract);
    expect(validateRules(rules([]))).toEqual(rules([]));
    expect(validateRules(rules([], ['goto_x']))).toEqual(rules([], ['goto_x']));
  });

  it.each([
    [rules(['vector'])],
    [rules(['<a b>'])],
    [rules(['<vector"'])],
    [rules([], ['rule:unknown'])],
    [rules([], ['1abc'])],
  ])('rejects %j', (value) => {
    expect(codeOf(() => validateRules(value))).toBe('invalid_rules');
  });

  it('limits the lists to 100 includes and 50 patterns', () => {
    const includes = (n: number) =>
      Array.from({ length: n }, (_, i) => `<h${i}>`);
    const patterns = (n: number) =>
      Array.from({ length: n }, (_, i) => `p${i}`);
    expect(
      codeOf(() => validateRules(rules(includes(100), patterns(50)))),
    ).toBe(null);
    expect(codeOf(() => validateRules(rules(includes(101))))).toBe(
      'invalid_rules',
    );
    expect(codeOf(() => validateRules(rules([], patterns(51))))).toBe(
      'invalid_rules',
    );
  });
});
