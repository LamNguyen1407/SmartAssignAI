import { LlmModels, servedModel } from './llm-models';

export interface ProbeRow {
  role: keyof LlmModels;
  requested: string;
  served?: string;
  latencyMs: number;
  ok: boolean;
  error?: string;
}

export interface ProbeCallers {
  gemini(model: string): Promise<unknown>;
  groq(model: string): Promise<unknown>;
}

const ROLES: (keyof LlmModels)[] = [
  'geminiAnswer',
  'geminiLight',
  'groqLarge',
  'groqSmall',
];

export async function probeModels(
  models: LlmModels,
  callers: ProbeCallers,
  clock: () => number = Date.now,
): Promise<ProbeRow[]> {
  const rows: ProbeRow[] = [];
  for (const role of ROLES) {
    const requested = models[role];
    const isGemini = role.startsWith('gemini');
    const start = clock();
    try {
      const response = await (isGemini
        ? callers.gemini(requested)
        : callers.groq(requested));
      rows.push({
        role,
        requested,
        served: servedModel(response),
        latencyMs: clock() - start,
        ok: true,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      rows.push({
        role,
        requested,
        latencyMs: clock() - start,
        ok: false,
        error: message.slice(0, 200),
      });
    }
  }
  return rows;
}

// Giữ lỗi nằm trong một ô của bảng Markdown: bỏ xuống dòng, escape `|`.
function tableCell(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

export function formatProbeTable(rows: ProbeRow[]): string {
  const lines = [
    '| role | requested | served | latencyMs | result |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.role} | ${r.requested} | ${r.served ?? ''} | ${r.latencyMs} | ${r.ok ? 'ok' : `error: ${tableCell(r.error ?? '')}`} |`,
    ),
  ];
  return lines.join('\n');
}
