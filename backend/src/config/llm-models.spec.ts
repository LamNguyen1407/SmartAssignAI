import {
  DEFAULT_LLM_MODELS,
  logLlmCall,
  resolveLlmModels,
  servedModel,
} from './llm-models';

describe('resolveLlmModels', () => {
  it('returns the defaults when no env var is set', () => {
    expect(resolveLlmModels({})).toEqual(DEFAULT_LLM_MODELS);
  });

  it('trims whitespace around a configured value', () => {
    expect(resolveLlmModels({ GROQ_MODEL_LARGE: ' groq-x ' }).groqLarge).toBe(
      'groq-x',
    );
  });

  it('falls back to the default for empty or whitespace-only values', () => {
    const models = resolveLlmModels({
      GEMINI_MODEL_ANSWER: '   ',
      GEMINI_MODEL_LIGHT: '',
      GROQ_MODEL_SMALL: undefined,
    });
    expect(models.geminiAnswer).toBe('gemini-3.5-flash-lite');
    expect(models.geminiLight).toBe('gemini-3.5-flash-lite');
    expect(models.groqSmall).toBe('openai/gpt-oss-20b');
    expect(models.groqLarge).toBe('openai/gpt-oss-120b');
  });

  it('reads process.env by default', () => {
    process.env.GEMINI_MODEL_LIGHT = 'from-process-env';
    try {
      expect(resolveLlmModels().geminiLight).toBe('from-process-env');
    } finally {
      delete process.env.GEMINI_MODEL_LIGHT;
    }
  });
});

describe('servedModel', () => {
  it('reads the Groq `model` field', () => {
    expect(servedModel({ model: 'openai/gpt-oss-120b', choices: [] })).toBe(
      'openai/gpt-oss-120b',
    );
  });

  it('reads modelVersion nested under `response` (generative-ai SDK)', () => {
    expect(
      servedModel({ response: { modelVersion: 'gemini-3.5-flash-lite-001' } }),
    ).toBe('gemini-3.5-flash-lite-001');
  });

  it('reads a top-level modelVersion (genai SDK)', () => {
    expect(servedModel({ modelVersion: 'gemini-3.5-flash-lite' })).toBe(
      'gemini-3.5-flash-lite',
    );
  });

  it('returns undefined when nothing is found', () => {
    expect(servedModel(null)).toBeUndefined();
    expect(servedModel({})).toBeUndefined();
  });
});

describe('logLlmCall', () => {
  it('logs exactly one llm_call line with the served model', () => {
    const logger = { log: jest.fn() };
    logLlmCall(logger, 'rewrite', 'openai/gpt-oss-120b', {
      model: 'openai/gpt-oss-120b',
    });
    expect(logger.log).toHaveBeenCalledTimes(1);
    expect(logger.log).toHaveBeenCalledWith(
      'llm_call role=rewrite requested=openai/gpt-oss-120b served=openai/gpt-oss-120b',
    );
  });

  it('logs served=unknown when the response carries no model', () => {
    const logger = { log: jest.fn() };
    logLlmCall(logger, 'answer', 'm', {});
    expect(logger.log).toHaveBeenCalledWith(
      'llm_call role=answer requested=m served=unknown',
    );
  });
});
