// Gọi thử bốn model đang cấu hình, in model thực sự phục vụ và độ trễ.
// Chạy: cd backend && node --env-file=.env -r ts-node/register -r tsconfig-paths/register scripts/probe-models.ts
import { GoogleGenerativeAI } from '@google/generative-ai';
import Groq from 'groq-sdk';
import { resolveLlmModels } from '../src/config/llm-models';
import { formatProbeTable, probeModels } from '../src/config/llm-probe';

const PROMPT = 'Trả lời đúng một từ: ok';

async function main(): Promise<void> {
  const missing = ['GEMINI_API_KEY', 'GROQ_API_KEY'].filter(
    (name) => !process.env[name]?.trim(),
  );
  if (missing.length > 0) {
    console.error(`Thiếu biến môi trường: ${missing.join(', ')}`);
    process.exit(1);
  }

  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

  const rows = await probeModels(resolveLlmModels(), {
    gemini: (model) =>
      genAI.getGenerativeModel({ model }).generateContent(PROMPT),
    groq: (model) =>
      groq.chat.completions.create({
        model,
        messages: [{ role: 'user', content: PROMPT }],
      }),
  });

  console.log(formatProbeTable(rows));
  if (rows.some((row) => !row.ok)) process.exit(1);
}

void main();
