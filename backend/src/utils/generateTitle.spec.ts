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
  });

  it('asks the configured light Gemini model', async () => {
    await expect(generateTitleFromAI('câu hỏi')).resolves.toBe('Tiêu đề');
    expect(generateContent).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-light-test' }),
    );
  });
});
