import { isObjectIdOrHexString } from 'mongoose';
import {
  EvidenceType,
  REVIEW_LEVEL_COUNT,
  STATIC_RULE_KINDS,
} from 'src/model/schemas/criterion.schema';

export interface CriterionShape {
  evidence: EvidenceType;
  levels: string[];
  outcomeCodes: string[];
  config: Record<string, unknown>;
}

const MAX_CYCLOMATIC_LIMIT = 100;

const hasExactKeys = (value: object, keys: string[]) => {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length && keys.every((key) => actual.includes(key))
  );
};

const isStaticRule = (rule: unknown): boolean => {
  if (typeof rule !== 'object' || rule === null) return false;
  const { kind, max } = rule as { kind?: unknown; max?: unknown };
  if (kind === 'max_cyclomatic') {
    return (
      hasExactKeys(rule, ['kind', 'max']) &&
      Number.isInteger(max) &&
      (max as number) >= 1 &&
      (max as number) <= MAX_CYCLOMATIC_LIMIT
    );
  }
  return (
    (STATIC_RULE_KINDS as readonly unknown[]).includes(kind) &&
    hasExactKeys(rule, ['kind'])
  );
};

const isNonEmptyListOf = (value: unknown, check: (item: unknown) => boolean) =>
  Array.isArray(value) && value.length > 0 && value.every(check);

// Mục lặp bị từ chối: bộ chấm cộng theo từng mục nên lặp làm đổi điểm trong im lặng.
const isUnique = (keys: string[]) => new Set(keys).size === keys.length;

const isConfigValid = ({ evidence, config }: CriterionShape): boolean => {
  switch (evidence) {
    case 'review':
      return hasExactKeys(config, []);
    case 'tests':
      return (
        hasExactKeys(config, ['groups']) &&
        isNonEmptyListOf(
          config.groups,
          (id) => typeof id === 'string' && isObjectIdOrHexString(id),
        ) &&
        isUnique((config.groups as string[]).map((id) => id.toLowerCase()))
      );
    case 'static':
      return (
        hasExactKeys(config, ['rules']) &&
        isNonEmptyListOf(config.rules, isStaticRule) &&
        isUnique(
          (config.rules as { kind: string; max?: number }[]).map(
            ({ kind, max }) => `${kind}:${max}`,
          ),
        )
      );
  }
};

// Hình dạng của `levels` và `config` theo loại bằng chứng (CriterionSnapshot, H1); mã chuẩn đầu ra
// lặp cũng là `invalid_config`.
export function validateCriterionShape(
  input: CriterionShape,
): { code: 'invalid_levels' | 'invalid_config' } | null {
  const levelCount = input.evidence === 'review' ? REVIEW_LEVEL_COUNT : 0;
  if (input.levels.length !== levelCount) return { code: 'invalid_levels' };
  return isConfigValid(input) && isUnique(input.outcomeCodes)
    ? null
    : { code: 'invalid_config' };
}
