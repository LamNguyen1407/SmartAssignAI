import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  API_URL,
  MONGODB_URI,
  SAMPLE_SPEC_DIR,
  apiAs,
  expectOk,
  savedCookies,
  seedCourse,
  seedOpenAssignment,
  seedUser,
  waitUntilReady,
} from '../support/seed';
import { sseFrames } from '../support/sse';

const QUESTION = 'Hoán đổi giá trị hai biến nguyên bằng tham chiếu trong C++ viết ra sao?';
// Model giả chép nguyên dòng đầu của câu đáp FAQ, nên code của giảng viên ở đây là cách để câu trả
// lời có C++. Bốn câu lệnh dồn một dòng: dài hơn GRAY_MIN_LINES (3), chưa tới maxCodeLines (10).
const FAQ_CODE = 'void hoanDoi(int &a, int &b) { int tam = a; a = b; b = tam; }';

// Đề mẫu (khoảng 7.600 token ước lượng) cộng phụ lục cho vượt FULL_CONTEXT_TOKEN_BUDGET=10000 của
// stack E2E; đề mẫu của các spec khác vẫn ở dưới ngưỡng nên giữ chế độ full_context.
function longSpec(): Buffer {
  const appendix = Array.from(
    { length: 12 },
    (_, i) =>
      `\n## ${i + 20}. Phụ lục ${i + 1}\n\n` +
      `Ghi chú vận hành số ${i + 1} của trạm sạc, chỉ để tham khảo khi đọc đề. `.repeat(20) +
      '\n',
  ).join('');
  return Buffer.from(readFileSync(path.join(SAMPLE_SPEC_DIR, 'spec.md'), 'utf8') + appendix);
}

test('a long spec is answered by retrieval and code in the answer is reviewed', async ({ page }) => {
  const { courseId } = await seedCourse(MONGODB_URI);
  const { assignmentId } = await seedOpenAssignment(API_URL, savedCookies('lecture'), courseId);
  const { cookies } = await seedUser(API_URL, MONGODB_URI, 'student');
  const student = await apiAs(API_URL, cookies);
  const lecturer = await apiAs(API_URL, savedCookies('lecture'));
  try {
    const upload = await lecturer.post(`/assignments/${assignmentId}/spec-versions`, {
      multipart: {
        file: { name: 'spec-dai.md', mimeType: 'text/markdown', buffer: longSpec() },
        language: 'vi',
      },
    });
    await expectOk(upload, 'POST /assignments/:id/spec-versions');
    const { documentId } = await upload.json();
    await waitUntilReady(lecturer, assignmentId, documentId);
    await expectOk(
      await lecturer.post(`/assignments/${assignmentId}/spec-versions/${documentId}/confirm`, {
        data: { protectedIdentifiers: [] },
      }),
      'POST /assignments/:id/spec-versions/:documentId/confirm',
    );
    const created = await lecturer.post('/faq', {
      data: { assignmentId, question: QUESTION, answer: FAQ_CODE },
    });
    await expectOk(created, 'POST /faq');
    const faq = await created.json();
    await expect
      .poll(async () => (await (await lecturer.get(`/faq/${faq.id}`)).json()).ingestStatus, {
        timeout: 60_000,
      })
      .toBe('ready');

    await expectOk(await student.post('/me/llm-consent'), 'POST /me/llm-consent');
    const newSession = async (): Promise<string> => {
      const res = await student.post('/chat/sessions', { data: { assignmentId } });
      await expectOk(res, 'POST /chat/sessions');
      return (await res.json()).data._id;
    };
    // Chỉ mục tìm kiếm của MongoDB cập nhật sau khi nạp xong một lúc; hỏi thử ở phiên khác tới khi
    // hết `retrieval_unavailable`, để câu hỏi trên trình duyệt chỉ kiểm luồng chính.
    const warmUp = await newSession();
    await expect
      .poll(
        async () => {
          const res = await student.post(`/chat/sessions/${warmUp}/messages/stream`, {
            data: { question: QUESTION },
          });
          await expectOk(res, 'POST /chat/sessions/:id/messages/stream');
          const last = sseFrames(await res.text()).at(-1);
          return last?.event === 'error' ? last.data.code : last?.event;
        },
        { timeout: 60_000, intervals: [3_000] },
      )
      .toBe('final');

    const sessionId = await newSession();
    await page.context().addCookies(cookies);
    await page.goto(`/chat/${sessionId}`);
    const streamed = page.waitForResponse(
      (r) =>
        r.url() === `${API_URL}/chat/sessions/${sessionId}/messages/stream` &&
        r.request().method() === 'POST',
    );
    const composer = page.getByRole('textbox', { name: 'Câu hỏi' });
    await composer.fill(QUESTION);
    await composer.press('Enter');

    const frames = sseFrames(await (await streamed).text());
    const final = frames.at(-1)!;
    expect(final.event).toBe('final');
    if (final.data.mode === 'full_context') {
      throw new Error('ai-api chưa chạy với FULL_CONTEXT_TOKEN_BUDGET=10000');
    }
    expect(final.data.mode).toBe('retrieval');
    expect(final.data.retrieval.unitRefs.length).toBeGreaterThan(0);
    expect(frames.filter((f) => f.event === 'step').map((f) => f.data.name)).toEqual([
      'load_scope',
      'retrieve',
      'generate',
      'review_code',
      'verify_citations',
    ]);
    expect(final.data.checks).toMatchObject({ codeBlocksReviewed: 1, codeBlocksReplaced: 0 });

    const answer = page.locator('[data-slot="message"]:not([data-align="end"])');
    await expect(
      answer.getByRole('button', { name: '1. FAQ của giảng viên (FAQ 1) · phiên bản 2' }),
    ).toBeVisible();
    await expect(answer.getByText(`Theo FAQ của giảng viên: ${FAQ_CODE}`)).toBeVisible();
  } finally {
    await student.dispose();
    await lecturer.dispose();
  }
});
