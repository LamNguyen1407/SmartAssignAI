import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  aggregateOutcomes,
  effectiveScore,
  levelToScore,
  passedOf,
} from './aggregation';

// Vector chung với bản Python (F-M5-3).
const { tolerance, cases } = readContractJson(
  'ai-contract/aggregation-cases.json',
);

const expectClose = (actual: number | null, expected: number | null) => {
  if (expected === null) expect(actual).toBeNull();
  else {
    expect(actual).not.toBeNull();
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
  }
};

describe('shared S6 vectors', () => {
  it('has the eleven cases of the contract', () => {
    expect(cases.map((c) => c.name)).toEqual(
      Array.from({ length: 11 }, (_, i) => `V${i + 1}`),
    );
  });

  it.each<[string, any]>(cases.map((c) => [c.name, c]))('%s', (_, vector) => {
    const scored = vector.criteria.map((criterion) => ({
      ...criterion,
      effectiveScore: effectiveScore(criterion),
    }));
    expect(scored).toHaveLength(vector.expected.criteria.length);
    vector.expected.criteria.forEach((expected, i) => {
      expect(scored[i].code).toBe(expected.code);
      expectClose(scored[i].effectiveScore, expected.effectiveScore);
      expect(passedOf(scored[i].effectiveScore, scored[i].threshold)).toBe(
        expected.passed,
      );
    });

    const rows = aggregateOutcomes(
      scored,
      vector.outcomes,
      vector.threshold,
      {},
    );
    expect(rows.map(({ level, code, met }) => ({ level, code, met }))).toEqual(
      vector.expected.outcomes.map(({ level, code, met }) => ({
        level,
        code,
        met,
      })),
    );
    vector.expected.outcomes.forEach((expected, i) =>
      expectClose(rows[i].attainment, expected.attainment),
    );
  });
});

describe('levelToScore', () => {
  it('maps the four levels to thirds', () => {
    expect(([0, 1, 2, 3] as const).map(levelToScore)).toEqual([
      0,
      1 / 3,
      2 / 3,
      1,
    ]);
  });
});

describe('effectiveScore', () => {
  it('prefers the level, then the score of the lecturer, 0 included', () => {
    const base = { score: 0.5, lecturerScore: 0.2, lecturerLevel: 0 };
    expect(effectiveScore(base)).toBe(0);
    expect(effectiveScore({ ...base, lecturerLevel: null })).toBe(0.2);
    expect(
      effectiveScore({ ...base, lecturerLevel: null, lecturerScore: 0 }),
    ).toBe(0);
  });
});

describe('aggregateOutcomes', () => {
  const outcome = (code: string, courseOutcomeCodes: string[]) => ({
    code,
    description: `Mô tả ${code}`,
    courseOutcomeCodes,
  });

  it('lists assignment rows, then course rows by first appearance, with descriptions', () => {
    const rows = aggregateOutcomes(
      [{ weight: 1, outcomeCodes: ['O1'], effectiveScore: 1 }],
      [outcome('O1', ['L.2', 'constructor']), outcome('O2', ['L.1', 'L.2'])],
      0.6,
      { 'L.1': 'Môn 1', 'L.2': 'Môn 2' },
    );
    expect(rows.map((row) => [row.level, row.code, row.description])).toEqual([
      ['assignment', 'O1', 'Mô tả O1'],
      ['assignment', 'O2', 'Mô tả O2'],
      ['course', 'L.2', 'Môn 2'],
      ['course', 'constructor', ''],
      ['course', 'L.1', 'Môn 1'],
    ]);
  });
});
