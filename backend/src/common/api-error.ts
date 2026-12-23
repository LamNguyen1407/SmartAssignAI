import { HttpException } from '@nestjs/common';

// Mã lỗi nghiệp vụ của hợp đồng K8 (chỉ mục M1), K13 (chỉ mục M2), K23 (phụ lục M3) và C10 (M4). Frontend đọc `code`.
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
  daily_quota_exceeded: 429,
  ip_rate_limited: 429,
  // K23 (M3)
  message_not_found: 404,
  message_not_rateable: 409,
  message_not_escalatable: 409,
  notification_not_found: 404,
  escalation_not_found: 404,
  escalation_not_open: 409,
  faq_not_found: 404,
  faq_retired: 409,
  invalid_applies_from_version: 400,
  personal_data_found: 400,
  // C10 (M4)
  invalid_compile_command: 400,
  invalid_submit_files: 400,
  invalid_rules: 400,
  invalid_zip: 400,
  invalid_test_group: 400,
  visibility_not_supported: 400,
  invalid_mode: 400,
  missing_files: 400,
  unexpected_file: 400,
  duplicate_file: 400,
  empty_file: 400,
  self_check_not_configured: 409,
  starter_upload_conflict: 409,
  self_check_quota_exceeded: 429,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export function apiError(
  code: ErrorCode,
  message: string,
  extra?: Record<string, unknown>,
): HttpException {
  const statusCode = ERROR_CODES[code];
  return new HttpException({ statusCode, code, message, ...extra }, statusCode);
}
