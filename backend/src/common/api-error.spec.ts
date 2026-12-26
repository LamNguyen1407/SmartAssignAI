import { readContractJson } from '../../test/helpers/contract-fixtures';
import { apiError, ERROR_CODES } from './api-error';

// Mười ba mã của K8 (chỉ mục M1), `spec_deleting` thêm sau, và hai mã của K13 (chỉ mục M2), kèm số HTTP.
const CODES: Record<string, number> = {
  ai_unavailable: 503,
  assignment_exists: 409,
  assignment_unavailable: 409,
  daily_quota_exceeded: 429,
  ip_rate_limited: 429,
  llm_consent_required: 409,
  session_busy: 409,
  session_read_only: 409,
  spec_deleting: 409,
  spec_is_current: 409,
  spec_not_confirmed: 409,
  spec_not_ready: 409,
  spec_not_retryable: 409,
  unsupported_format: 415,
  upstream_rejected: 502,
  upstream_unavailable: 503,
};

// Mã của K23 (phụ lục hợp đồng M3).
const K23: Record<string, number> = {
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
};

// Các mã của C10 trong hợp đồng M4.
const C10: Record<string, number> = {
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
};

// Các mã của H6 trong hợp đồng M5.
const H6: Record<string, number> = {
  duplicate_code: 400,
  unknown_course_outcome: 400,
  unknown_outcome: 400,
  unknown_test_group: 400,
  invalid_levels: 400,
  invalid_config: 400,
  too_many_criteria: 400,
  unknown_criterion: 400,
  unknown_suggestion: 400,
  invalid_score: 400,
  level_not_allowed: 400,
  zip_limits_exceeded: 400,
  no_student_folders: 400,
  outcome_in_use: 409,
  edit_conflict: 409,
  criterion_exists: 409,
  test_group_in_use: 409,
  assessment_not_ready: 409,
  assessment_in_progress: 409,
  assessment_limit_reached: 409,
  assessment_released: 409,
  assessment_not_released: 409,
  assessment_conflict: 409,
  assessment_not_reviewed: 409,
  bulk_not_releasable: 409,
  file_too_large: 413,
};

// Mã mới của M6 (hợp đồng M6, mục "Mã lỗi mới").
const M6: Record<string, number> = {
  bridge_empty: 409,
  class_too_small: 409,
  role_not_supported: 403,
  user_rate_limited: 429,
  auth_rate_limited: 429,
  account_gone: 401,
};

describe('api-error', () => {
  it('lists exactly the K8, K13, K23, C10, H6 and M6 codes with their HTTP status', () => {
    const all = { ...CODES, ...K23, ...C10, ...H6, ...M6 };
    expect(Object.keys(ERROR_CODES).sort()).toEqual(Object.keys(all).sort());
    expect(Object.keys(CODES)).toHaveLength(16);
    for (const [code, status] of Object.entries(all)) {
      expect(ERROR_CODES[code as keyof typeof ERROR_CODES]).toBe(status);
    }
  });

  it('builds an HttpException with {statusCode, code, message}', () => {
    const err = apiError('unsupported_format', 'x');
    expect(err.getStatus()).toBe(415);
    expect(err.getResponse()).toEqual({
      statusCode: 415,
      code: 'unsupported_format',
      message: 'x',
    });
  });

  it('merges extra fields after the message, matching the quota fixture', () => {
    const err = apiError(
      'daily_quota_exceeded',
      'Bạn đã dùng hết 30 câu hỏi của hôm nay. Lượt hỏi được làm mới lúc 00:00 giờ Việt Nam.',
      { limit: 30, resetAt: '2026-12-11T17:00:00.000Z' },
    );
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toEqual(
      readContractJson('browser-contract/quota-exceeded.json'),
    );
  });

  it('builds the self-check quota error with limit and resetAt', () => {
    const extra = { limit: 10, resetAt: '2026-12-11T17:00:00.000Z' };
    const err = apiError('self_check_quota_exceeded', 'x', extra);
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toEqual({
      statusCode: 429,
      code: 'self_check_quota_exceeded',
      message: 'x',
      ...extra,
    });
  });

  it('matches the IP limit fixture without extra fields', () => {
    const err = apiError(
      'ip_rate_limited',
      'Có quá nhiều yêu cầu từ mạng của bạn, hãy thử lại sau ít phút.',
    );
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toEqual(
      readContractJson('browser-contract/ip-rate-limited.json'),
    );
  });
});
