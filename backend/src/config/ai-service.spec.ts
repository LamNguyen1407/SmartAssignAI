import { resolveAiServiceConfig } from './ai-service';

const SECRET = 'S'.repeat(32);
const valid = {
  AI_SERVICE_TOKEN: 'T'.repeat(32),
  USER_REF_SECRET: SECRET,
};

describe('resolveAiServiceConfig', () => {
  it('uses the documented defaults', () => {
    expect(resolveAiServiceConfig(valid)).toEqual({
      baseUrl: 'http://localhost:8100',
      token: 'T'.repeat(32),
      requestTimeoutMs: 10000,
      // Lớn hơn ANSWER_DEADLINE_S (90 s) của ai: ai có thể im lặng tới hạn của nó.
      streamIdleTimeoutMs: 100000,
      // Lớn hơn IMPROVEMENT_DRAFT_DEADLINE_S (60 s) của ai.
      draftTimeoutMs: 75000,
      specMaxBytes: 10485760,
      chatMaxCodeLines: 10,
      chatHistoryMaxMessages: 40,
      userRefSecret: SECRET,
    });
  });

  it('names both missing required variables and no value', () => {
    expect.assertions(2);
    try {
      resolveAiServiceConfig({});
    } catch (e) {
      expect(e.message).toContain('AI_SERVICE_TOKEN');
      expect(e.message).toContain('USER_REF_SECRET');
    }
  });

  it.each(['AI_SERVICE_TOKEN', 'USER_REF_SECRET'])(
    'rejects a 31 character %s without echoing it',
    (name) => {
      const short = 'x'.repeat(31);
      expect.assertions(2);
      try {
        resolveAiServiceConfig({ ...valid, [name]: short });
      } catch (e) {
        expect(e.message).toContain(name);
        expect(e.message).not.toContain(short);
      }
    },
  );

  it('rejects SPEC_MAX_BYTES=abc by name', () => {
    expect(() =>
      resolveAiServiceConfig({ ...valid, SPEC_MAX_BYTES: 'abc' }),
    ).toThrow(/SPEC_MAX_BYTES/);
  });

  it('rejects AI_DRAFT_TIMEOUT_MS=0 by name', () => {
    expect(() =>
      resolveAiServiceConfig({ ...valid, AI_DRAFT_TIMEOUT_MS: '0' }),
    ).toThrow(/AI_DRAFT_TIMEOUT_MS/);
  });

  it('accepts CHAT_MAX_CODE_LINES 1..200 only', () => {
    expect(() =>
      resolveAiServiceConfig({ ...valid, CHAT_MAX_CODE_LINES: '0' }),
    ).toThrow(/CHAT_MAX_CODE_LINES/);
    expect(() =>
      resolveAiServiceConfig({ ...valid, CHAT_MAX_CODE_LINES: '201' }),
    ).toThrow(/CHAT_MAX_CODE_LINES/);
    expect(
      resolveAiServiceConfig({ ...valid, CHAT_MAX_CODE_LINES: '200' })
        .chatMaxCodeLines,
    ).toBe(200);
  });

  it('accepts CHAT_HISTORY_MAX_MESSAGES 1..40 only', () => {
    expect(() =>
      resolveAiServiceConfig({ ...valid, CHAT_HISTORY_MAX_MESSAGES: '41' }),
    ).toThrow(/CHAT_HISTORY_MAX_MESSAGES/);
    expect(
      resolveAiServiceConfig({ ...valid, CHAT_HISTORY_MAX_MESSAGES: '1' })
        .chatHistoryMaxMessages,
    ).toBe(1);
  });

  it('reports every broken variable in one error', () => {
    expect.assertions(2);
    try {
      resolveAiServiceConfig({
        ...valid,
        SPEC_MAX_BYTES: 'abc',
        AI_REQUEST_TIMEOUT_MS: '-5',
      });
    } catch (e) {
      expect(e.message).toContain('SPEC_MAX_BYTES');
      expect(e.message).toContain('AI_REQUEST_TIMEOUT_MS');
    }
  });
});
