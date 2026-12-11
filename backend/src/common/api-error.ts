import { HttpException } from '@nestjs/common';

// Mười ba mã lỗi nghiệp vụ của hợp đồng K8 (chỉ mục M1). Frontend đọc `code`.
export const ERROR_CODES = {
  assignment_exists: 409,
  spec_not_confirmed: 409,
  spec_not_ready: 409,
  spec_is_current: 409,
  spec_not_retryable: 409,
  unsupported_format: 415,
  ai_unavailable: 503,
  session_read_only: 409,
  assignment_unavailable: 409,
  session_busy: 409,
  upstream_unavailable: 503,
  upstream_rejected: 502,
  llm_consent_required: 409,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export function apiError(code: ErrorCode, message: string): HttpException {
  const statusCode = ERROR_CODES[code];
  return new HttpException({ statusCode, code, message }, statusCode);
}
