import { expect, test } from '@playwright/test';
import {
  API_URL,
  LEGACY_ANSWER,
  LEGACY_QUESTION,
  MONGODB_URI,
  apiAs,
  expectOk,
  seedCourse,
  seedLegacySession,
  seedUser,
  type Cookie,
} from '../support/seed';

let student: { userId: string; cookies: Cookie[] };
let sessionId: string;

test.beforeEach(async ({ page }) => {
  const { courseId } = await seedCourse(MONGODB_URI);
  student = await seedUser(API_URL, MONGODB_URI, 'student');
  // ChatPanel đặt thẻ đồng ý trước thông báo "chỉ xem": sinh viên phải đồng ý rồi mới thấy thông báo.
  const api = await apiAs(API_URL, student.cookies);
  try {
    await expectOk(await api.post('/me/llm-consent'), 'POST /me/llm-consent');
  } finally {
    await api.dispose();
  }
  ({ sessionId } = await seedLegacySession(MONGODB_URI, student.userId, courseId));
  await page.context().addCookies(student.cookies);
});

test('legacy session is read-only', async ({ page }) => {
  await page.goto(`/chat/${sessionId}`);
  await expect(page.getByText(LEGACY_QUESTION, { exact: true })).toBeVisible();
  await expect(page.getByText(LEGACY_ANSWER, { exact: true })).toBeVisible();
  await expect(page.getByText('Phiên cũ — chỉ xem')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Câu hỏi' })).toHaveCount(0);

  const api = await apiAs(API_URL, student.cookies);
  try {
    const res = await api.post(`/chat/sessions/${sessionId}/messages/stream`, {
      data: { question: 'x' },
    });
    expect(res.status()).toBe(409);
    expect(await res.json()).toEqual({
      statusCode: 409,
      code: 'session_read_only',
      message: expect.any(String),
    });
  } finally {
    await api.dispose();
  }
});
