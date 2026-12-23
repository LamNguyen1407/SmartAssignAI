// Mã chuẩn đầu ra (hợp đồng H1 của M5): 1-20 chữ, số hoặc `._-`, ở dạng NFC.
export const OUTCOME_CODE_PATTERN = /^[\p{L}\p{N}._-]{1,20}$/u;

// Bàn phím Mac gửi tiếng Việt ở dạng NFD; đưa về NFC để cùng một mã luôn cùng một chuỗi.
export const normalizeOutcomeCode = (value: unknown): unknown =>
  typeof value === 'string' ? value.normalize('NFC').trim() : value;

export const normalizeOutcomeCodes = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(normalizeOutcomeCode) : value;
