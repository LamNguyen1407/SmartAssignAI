import type { APIResponse } from '@playwright/test';

export type SseFrame = { event: string; data: Record<string, any> };

// "Khung SSE" (K6 mục 1–5): mỗi khung là `event: …\ndata: {…}`, cách nhau một dòng trống.
export function sseFrames(body: string): SseFrame[] {
  return body
    .split('\n\n')
    .map((frame) => /^event: (.+)\ndata: (.+)$/.exec(frame))
    .filter((match) => match !== null)
    .map(([, event, data]) => ({ event, data: JSON.parse(data) }));
}

// Backend đóng stream sau sự kiện kết thúc (K9) nên đọc trọn thân là đủ.
export async function readFinal(res: APIResponse): Promise<Record<string, any>> {
  const frames = sseFrames(await res.text());
  const final = frames.find((f) => f.event === 'final');
  if (final) return final.data;
  const error = frames.find((f) => f.event === 'error');
  throw new Error(
    error ? `stream kết thúc bằng error: ${error.data.code}` : 'stream không có khung final',
  );
}
