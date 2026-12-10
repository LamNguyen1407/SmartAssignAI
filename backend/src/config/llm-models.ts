export interface LlmModels {
  geminiAnswer: string;
  geminiLight: string;
  groqLarge: string;
  groqSmall: string;
}

export const DEFAULT_LLM_MODELS: LlmModels = {
  geminiAnswer: 'gemini-3.5-flash-lite',
  geminiLight: 'gemini-3.5-flash-lite',
  groqLarge: 'openai/gpt-oss-120b',
  groqSmall: 'openai/gpt-oss-20b',
};

export type LlmRole =
  | 'cache_check'
  | 'summary'
  | 'rewrite'
  | 'classify'
  | 'reasoning'
  | 'answer'
  | 'title';

const ENV_NAMES: Record<keyof LlmModels, string> = {
  geminiAnswer: 'GEMINI_MODEL_ANSWER',
  geminiLight: 'GEMINI_MODEL_LIGHT',
  groqLarge: 'GROQ_MODEL_LARGE',
  groqSmall: 'GROQ_MODEL_SMALL',
};

export function resolveLlmModels(
  env: Record<string, string | undefined> = process.env,
): LlmModels {
  const resolved = { ...DEFAULT_LLM_MODELS };
  for (const key of Object.keys(ENV_NAMES) as (keyof LlmModels)[]) {
    const value = env[ENV_NAMES[key]]?.trim();
    if (value) resolved[key] = value;
  }
  return resolved;
}

function stringField(source: unknown, field: string): string | undefined {
  if (typeof source !== 'object' || source === null) return undefined;
  const value = (source as Record<string, unknown>)[field];
  return typeof value === 'string' && value ? value : undefined;
}

// Groq: `model`. @google/generative-ai (0.24) does not type `modelVersion`,
// so it is read as a raw REST field, nested under `response`. @google/genai
// puts `modelVersion` at the top level.
export function servedModel(response: unknown): string | undefined {
  if (typeof response !== 'object' || response === null) return undefined;
  return (
    stringField(response, 'model') ??
    stringField(response, 'modelVersion') ??
    stringField((response as Record<string, unknown>).response, 'modelVersion')
  );
}

export function logLlmCall(
  logger: { log(message: string): void },
  role: LlmRole,
  requested: string,
  response: unknown,
): void {
  logger.log(
    `llm_call role=${role} requested=${requested} served=${servedModel(response) ?? 'unknown'}`,
  );
}
