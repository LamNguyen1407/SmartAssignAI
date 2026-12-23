import { readContractJson } from '../../test/helpers/contract-fixtures';
import { apiError, ERROR_CODES } from './api-error';

// Mười ba mã của K8 (chỉ mục M1) và hai mã của K13 (chỉ mục M2), kèm số HTTP.
const CODES: Record<string, number> = {
  ai_unavailable: 503,
  assignment_exists: 409,
  assignment_unavailable: 409,
  daily_quota_exceeded: 429,
  ip_rate_limited: 429,
  llm_consent_required: 409,
  session_busy: 409,
  session_read_only: 409,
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

describe('api-error', () => {
  it('lists exactly the K8, K13 and K23 codes with their HTTP status', () => {
    const all = { ...CODES, ...K23 };
    expect(Object.keys(ERROR_CODES).sort()).toEqual(Object.keys(all).sort());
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
