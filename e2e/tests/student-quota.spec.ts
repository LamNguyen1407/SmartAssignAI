import { expect, test } from '@playwright/test';
import {
  API_URL,
  MONGODB_URI,
  apiAs,
  expectOk,
  savedCookies,
  seedChatQuota,
  seedCourse,
  seedOpenAssignment,
  seedUser,
} from '../support/seed';

const QUESTION = 'Hàm normalizePlate trả về gì khi biển số nhập vào không hợp lệ?';
// Mặc định của CHAT_DAILY_QUOTA (backend/src/config/chat-limits.ts).
const DAILY_QUOTA = 30;

test("student who used the day's quota sees when to come back", async ({ page }) => {
  const { courseId } = await seedCourse(MONGODB_URI);
  const { assignmentId } = await seedOpenAssignment(API_URL, savedCookies('lecture'), courseId);
  const student = await seedUser(API_URL, MONGODB_URI, 'student');
  await seedChatQuota(MONGODB_URI, student.userId, DAILY_QUOTA);

  const api = await apiAs(API_URL, student.cookies);
  try {
    await expectOk(await api.post('/me/llm-consent'), 'POST /me/llm-consent');
    const created = await api.post('/chat/sessions', { data: { assignmentId } });
    await expectOk(created, 'POST /chat/sessions');
    const sessionId = (await created.json()).data._id;

    await page.context().addCookies(student.cookies);
    await page.goto(`/chat/${sessionId}`);
    const composer = page.getByRole('textbox', { name: 'Câu hỏi' });
    await composer.fill(QUESTION);
    await composer.press('Enter');

    const notice = page.getByText(`Bạn đã dùng hết ${DAILY_QUOTA} câu hỏi của hôm nay`);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('(giờ Việt Nam)');
    // Câu của server trong thân 429 không được hiện ra (K13), và hỏi lại hôm nay là vô ích.
    await expect(page.getByText('Lượt hỏi được làm mới')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);

    const messages = await api.get(`/chat/get-messages/${sessionId}`);
    await expectOk(messages, 'GET /chat/get-messages/:id');
    expect((await messages.json()).data).toEqual([]);
  } finally {
    await api.dispose();
  }
});
