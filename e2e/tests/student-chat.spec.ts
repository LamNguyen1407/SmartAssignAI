import { expect, test } from '@playwright/test';
import { LLM_CONSENT_VI } from '../../frontend/src/const/llmConsent';
import {
  API_URL,
  MONGODB_URI,
  apiAs,
  expectOk,
  savedCookies,
  seedCourse,
  seedOpenAssignment,
  seedUser,
  type Cookie,
} from '../support/seed';

// SAMPLE-001 (ai/evaluation/datasets/sample-v0.jsonl:1).
const QUESTION = 'Hàm normalizePlate trả về gì khi biển số nhập vào không hợp lệ?';
// SAMPLE-004 (ai/evaluation/datasets/sample-v0.jsonl:4): model giả trích mục 3.3 của đề mẫu.
const FOLLOW_UP = 'Dòng đầu tiên của tệp nhật ký là gì? readSessions có phải kiểm tra dòng đó không?';
const ANSWER_TIMEOUT = 60_000;
const SECTION_NO = /^\d+(\.\d+)*$/;

// Khung `final` trong thân SSE backend gửi cho trình duyệt: `event: final\ndata: {...}` (K6, K9).
function finalFrame(body: string): { suggestedTitle: string | null } {
  const frame = body.split('\n\n').find((f) => f.startsWith('event: final\n'));
  if (!frame) throw new Error('stream không có khung final');
  return JSON.parse(frame.slice('event: final\ndata: '.length));
}

let assignment: { assignmentId: string; title: string };
let student: { userId: string; cookies: Cookie[] };

test.beforeEach(async ({ page }) => {
  const { courseId } = await seedCourse(MONGODB_URI);
  assignment = await seedOpenAssignment(API_URL, savedCookies('lecture'), courseId);
  student = await seedUser(API_URL, MONGODB_URI, 'student');
  await page.context().addCookies(student.cookies);
});

test('asks and sees streamed answer with citations', async ({ page }) => {
  // Ghi lại trạng thái DOM ở mỗi lần đổi: có chữ của câu trả lời mà chưa có trích dẫn nào nghĩa là
  // `delta` đã hiện trước `final`. Model giả viết xong trong chưa tới một giây, nên hỏi định kỳ dễ trượt.
  await page.addInitScript(() => {
    const record = () => {
      for (const message of document.querySelectorAll(
        '[data-slot="message"]:not([data-align="end"])',
      )) {
        const text = message.querySelector('[data-slot="bubble-content"]')?.textContent?.trim();
        const cited = [...message.querySelectorAll('button')].some((b) =>
          /· phiên bản \d+$/.test(b.textContent ?? ''),
        );
        if (text && !cited) (window as { textBeforeCitations?: boolean }).textBeforeCitations = true;
      }
    };
    new MutationObserver(record).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });

  await page.goto('/chat');
  await expect(page.getByText(LLM_CONSENT_VI.title)).toBeVisible();
  const composer = page.getByRole('textbox', { name: 'Câu hỏi' });
  await expect(composer).toHaveCount(0);
  await page.getByRole('button', { name: LLM_CONSENT_VI.accept }).click();
  await expect(composer).toBeVisible();
  // K9: backend ghi nhận đúng phiên bản câu chữ sinh viên vừa đọc (LLM_CONSENT_VERSION của backend).
  const consent = await page.request.get(`${API_URL}/me/llm-consent`);
  await expectOk(consent, 'GET /me/llm-consent');
  expect(await consent.json()).toEqual({
    consentedAt: expect.any(String),
    version: LLM_CONSENT_VI.version,
  });

  await page.reload();
  await expect(composer).toBeVisible();
  await expect(page.getByText(LLM_CONSENT_VI.title)).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Bài tập lớn' }).click();
  await page.getByRole('option', { name: assignment.title }).click();
  await composer.fill(QUESTION);
  await composer.press('Enter');
  await page.waitForURL(/\/chat\/[0-9a-f]{24}$/);
  const sessionId = page.url().split('/').pop()!;

  const answer = page.locator('[data-slot="message"]:not([data-align="end"])');
  const citations = answer.getByRole('button', { name: /^\d+\. .+ · phiên bản 1$/ });
  await expect
    .poll(() => page.evaluate(() => (window as { textBeforeCitations?: boolean }).textBeforeCitations))
    .toBe(true);
  await expect(citations.first()).toBeVisible({ timeout: ANSWER_TIMEOUT });
  await expect(answer.getByText('AI', { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByText(QUESTION, { exact: true })).toBeVisible();
  await expect(answer.locator('[data-slot="bubble-content"]')).not.toBeEmpty();
  await expect(citations.first()).toBeVisible();
  const order = await page
    .locator('[data-slot="message"]')
    .evaluateAll((items) =>
      items.map((m) => (m.getAttribute('data-align') === 'end' ? 'user' : 'assistant')),
    );
  expect(order).toEqual(['user', 'assistant']);
  await expect(page.locator(`a[href="/chat/${sessionId}"] h3`)).toHaveText(/^Hàm normalizePlate/);

  // Câu thứ hai cùng phiên: backend gửi lịch sử khác rỗng (K5) nên ai-api không gợi ý tiêu đề, và
  // trích dẫn đi hết chuỗi ai → NestJS → Mongo → GET /chat/get-messages vẫn giữ `sectionNo` (K6).
  const sessionTitle = async () => {
    const res = await page.request.get(`${API_URL}/chat/get-session-by-id/${sessionId}`);
    await expectOk(res, 'GET /chat/get-session-by-id/:id');
    return (await res.json()).data.title as string;
  };
  const title = await sessionTitle();
  await page.evaluate(() => {
    (window as { textBeforeCitations?: boolean }).textBeforeCitations = false;
  });
  const streamUrl = `${API_URL}/chat/sessions/${sessionId}/messages/stream`;
  const streamed = page.waitForResponse(
    (r) => r.url() === streamUrl && r.request().method() === 'POST',
  );
  await composer.fill(FOLLOW_UP);
  await composer.press('Enter');
  await expect
    .poll(() => page.evaluate(() => (window as { textBeforeCitations?: boolean }).textBeforeCitations))
    .toBe(true);
  await expect(
    answer.nth(1).getByRole('button', { name: /^\d+\. .+ · phiên bản 1$/ }).first(),
  ).toBeVisible({ timeout: ANSWER_TIMEOUT });
  expect(finalFrame(await (await streamed).text()).suggestedTitle).toBeNull();
  expect(await sessionTitle()).toBe(title);

  const res = await page.request.get(`${API_URL}/chat/get-messages/${sessionId}`);
  await expectOk(res, 'GET /chat/get-messages/:id');
  const messages: { type: string; citations?: { sectionNo: string | null }[] }[] = (
    await res.json()
  ).data;
  expect(messages.map((m) => m.type)).toEqual(['user', 'assistant', 'user', 'assistant']);
  for (const message of messages.filter((m) => m.type === 'assistant')) {
    const sectionNos = (message.citations ?? []).map((c) => c.sectionNo);
    expect(sectionNos.length).toBeGreaterThan(0);
    expect(sectionNos).toEqual(sectionNos.map(() => expect.stringMatching(SECTION_NO)));
  }
});

test('archived assignment becomes read-only', async ({ page }) => {
  const studentApi = await apiAs(API_URL, student.cookies);
  const lecturerApi = await apiAs(API_URL, savedCookies('lecture'));
  try {
    await expectOk(await studentApi.post('/me/llm-consent'), 'POST /me/llm-consent');
    const created = await studentApi.post('/chat/sessions', {
      data: { assignmentId: assignment.assignmentId },
    });
    await expectOk(created, 'POST /chat/sessions');
    const sessionId = (await created.json()).data._id;
    await expectOk(
      await lecturerApi.patch(`/assignments/${assignment.assignmentId}`, {
        data: { status: 'archived' },
      }),
      'PATCH /assignments/:id',
    );

    await page.goto(`/chat/${sessionId}`);
    await expect(page.getByRole('textbox', { name: 'Câu hỏi' })).toBeDisabled();
    await expect(page.getByText('đã đóng')).toBeVisible();

    const res = await studentApi.post(`/chat/sessions/${sessionId}/messages/stream`, {
      data: { question: 'x' },
    });
    expect(res.status()).toBe(409);
    expect(await res.json()).toEqual({
      statusCode: 409,
      code: 'assignment_unavailable',
      message: expect.any(String),
    });
  } finally {
    await studentApi.dispose();
    await lecturerApi.dispose();
  }
});
