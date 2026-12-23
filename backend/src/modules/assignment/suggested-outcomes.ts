import { OUTCOME_CODE_PATTERN } from 'src/model/dtos/outcome-code';
import { SuggestedOutcome } from 'src/model/schemas/document.schema';

const MAX_SUGGESTED_OUTCOMES = 20; // H3
const MAX_DESCRIPTION = 1000; // OutcomeSnapshot, H1

const isSuggestion = (item: unknown): item is SuggestedOutcome => {
  const { code, description } = (item ?? {}) as Record<string, unknown>;
  if (typeof code !== 'string' || typeof description !== 'string') return false;
  const length = Array.from(description).length;
  return (
    OUTCOME_CODE_PATTERN.test(code) &&
    code === code.normalize('NFC') &&
    length >= 1 &&
    length <= MAX_DESCRIPTION
  );
};

// Gợi ý là tuỳ chọn và không tin được: bỏ từng mục sai, cắt ở giới hạn, không bao giờ ném lỗi.
export function cleanSuggestedOutcomes(raw: unknown): {
  outcomes: SuggestedOutcome[];
  malformed: number;
  overLimit: number;
} {
  if (raw === undefined || raw === null) {
    return { outcomes: [], malformed: 0, overLimit: 0 };
  }
  // Không phải danh sách thì cả khối tính là một mục sai.
  const items: unknown[] = Array.isArray(raw) ? raw : [null];
  const valid = items.filter(isSuggestion);
  const outcomes = valid
    .slice(0, MAX_SUGGESTED_OUTCOMES)
    .map(({ code, description }) => ({ code, description }));
  return {
    outcomes,
    malformed: items.length - valid.length,
    overLimit: valid.length - outcomes.length,
  };
}
