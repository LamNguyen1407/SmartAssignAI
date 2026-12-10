import { GoogleGenAI } from '@google/genai';
import { Logger } from '@nestjs/common';
import { logLlmCall, resolveLlmModels } from 'src/config/llm-models';

const llmLogger = new Logger('LLM');

export async function generateTitleFromAI(message: string): Promise<string> {
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  try {
    const prompt = `
            Hãy tạo một tiêu đề ngắn gọn, mô tả (tối đa 6 từ) câu hỏi này.
            Không sử dụng dấu ngoặc kép. Chỉ ghi trực tiếp tiêu đề.
            Câu hỏi: "${message}"
        `;
    const model = resolveLlmModels().geminiLight;
    const response = await client.models.generateContent({
      model,
      contents: prompt,
    });
    logLlmCall(llmLogger, 'title', model, response);
    const title = response.text?.trim();
    return title || 'New Chat';
  } catch (err) {
    console.error('AI Title Generation Error:', err);
    return 'New Chat';
  }
}
