import { Logger } from '@nestjs/common';
import { GoogleGenAI } from '@google/genai';
import { generateTitleFromAI } from './generateTitle';

jest.mock('@google/genai');

describe('generateTitleFromAI', () => {
  const generateContent = jest.fn();

  beforeEach(() => {
    generateContent.mockReset().mockResolvedValue({ text: ' Tiêu đề ' });
    (GoogleGenAI as unknown as jest.Mock).mockImplementation(() => ({
      models: { generateContent },
    }));
    process.env.GEMINI_MODEL_LIGHT = 'gemini-light-test';
  });

  afterEach(() => {
    delete process.env.GEMINI_MODEL_LIGHT;
    jest.restoreAllMocks();
  });

  it('asks the configured light Gemini model', async () => {
    await expect(generateTitleFromAI('câu hỏi')).resolves.toBe('Tiêu đề');
    expect(generateContent).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-light-test' }),
    );
  });

  it('logs the title role with the requested and served model', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    generateContent.mockResolvedValue({
      text: 'Tiêu đề',
      modelVersion: 'served-gemini',
    });

    await generateTitleFromAI('câu hỏi');

    const lines = log.mock.calls
      .map(([m]) => String(m))
      .filter((m) => m.startsWith('llm_call'));
    expect(lines).toEqual([
      'llm_call role=title requested=gemini-light-test served=served-gemini',
    ]);
  });
});
