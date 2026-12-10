import { formatProbeTable, probeModels } from './llm-probe';

describe('probeModels', () => {
  const models = {
    geminiAnswer: 'g-answer',
    geminiLight: 'g-light',
    groqLarge: 'q-large',
    groqSmall: 'q-small',
  };

  function clockFrom(values: number[]) {
    let i = 0;
    return () => values[i++];
  }

  it('records served model and latency for successful calls', async () => {
    const gemini = jest
      .fn()
      .mockImplementation((model: string) =>
        Promise.resolve({ response: { modelVersion: `${model}-001` } }),
      );
    const groq = jest
      .fn()
      .mockImplementation((model: string) => Promise.resolve({ model }));

    const rows = await probeModels(
      models,
      { gemini, groq },
      clockFrom([0, 120, 120, 300, 300, 310, 310, 400]),
    );

    expect(rows).toEqual([
      {
        role: 'geminiAnswer',
        requested: 'g-answer',
        served: 'g-answer-001',
        latencyMs: 120,
        ok: true,
      },
      {
        role: 'geminiLight',
        requested: 'g-light',
        served: 'g-light-001',
        latencyMs: 180,
        ok: true,
      },
      {
        role: 'groqLarge',
        requested: 'q-large',
        served: 'q-large',
        latencyMs: 10,
        ok: true,
      },
      {
        role: 'groqSmall',
        requested: 'q-small',
        served: 'q-small',
        latencyMs: 90,
        ok: true,
      },
    ]);
    expect(gemini).toHaveBeenCalledWith('g-answer');
    expect(groq).toHaveBeenCalledWith('q-small');
  });

  it('catches a failing call, truncates the error and keeps probing', async () => {
    const gemini = jest.fn().mockRejectedValue(new Error('x'.repeat(500)));
    const groq = jest.fn().mockResolvedValue({ model: 'm' });

    const rows = await probeModels(models, { gemini, groq });

    expect(rows).toHaveLength(4);
    expect(rows[0].ok).toBe(false);
    expect(rows[0].error).toHaveLength(200);
    expect(rows[2].ok).toBe(true);
    expect(groq).toHaveBeenCalledTimes(2);
  });
});

describe('formatProbeTable', () => {
  it('renders a Markdown table with four data rows', () => {
    const table = formatProbeTable([
      {
        role: 'geminiAnswer',
        requested: 'a',
        served: 'b',
        latencyMs: 5,
        ok: true,
      },
      {
        role: 'geminiLight',
        requested: 'a',
        latencyMs: 6,
        ok: false,
        error: 'boom',
      },
      { role: 'groqLarge', requested: 'a', latencyMs: 7, ok: true },
      { role: 'groqSmall', requested: 'a', latencyMs: 8, ok: true },
    ]);
    const lines = table.split('\n');

    expect(lines[0]).toBe('| role | requested | served | latencyMs | result |');
    expect(lines).toHaveLength(2 + 4);
    expect(lines[2]).toContain('geminiAnswer');
    expect(lines[3]).toContain('boom');
  });

  it('keeps an error with a pipe and a newline inside one table cell', () => {
    const table = formatProbeTable([
      {
        role: 'geminiLight',
        requested: 'a',
        latencyMs: 6,
        ok: false,
        error: 'bad | thing\r\nsecond line',
      },
    ]);
    const lines = table.split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe(
      '| geminiLight | a |  | 6 | error: bad \\| thing second line |',
    );
  });
});
