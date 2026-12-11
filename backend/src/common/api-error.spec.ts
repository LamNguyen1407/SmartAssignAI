import { apiError, ERROR_CODES } from './api-error';

// Mười ba mã của K8 trong chỉ mục M1, kèm số HTTP.
const K8: Record<string, number> = {
  ai_unavailable: 503,
  assignment_exists: 409,
  assignment_unavailable: 409,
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

describe('api-error', () => {
  it('lists exactly the thirteen K8 codes with their HTTP status', () => {
    expect(Object.keys(ERROR_CODES).sort()).toEqual(Object.keys(K8).sort());
    expect(Object.keys(K8)).toHaveLength(13);
    for (const [code, status] of Object.entries(K8)) {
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
});
