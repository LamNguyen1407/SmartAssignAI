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
const ANSWER_TIMEOUT = 60_000;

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
