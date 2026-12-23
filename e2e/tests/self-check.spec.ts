import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { LLM_CONSENT_VI } from '../../frontend/src/const/llmConsent';
import {
  API_URL,
  MONGODB_URI,
  SAMPLE_COMPILE_COMMAND,
  SAMPLE_FIXTURES_DIR,
  savedCookies,
  seedCourse,
  seedOpenAssignment,
  seedSelfCheck,
  seedUser,
  zipDirectory,
} from '../support/seed';

// Chờ runner nhận job (poll 2 s) và chạy hết các lượt biên dịch, test, sanitizer.
const CHECK_TIMEOUT = 120_000;

let assignment: { assignmentId: string; title: string };

function solution(name: string): Buffer {
  return readFileSync(path.join(SAMPLE_FIXTURES_DIR, 'sample-solutions', name, 'charging.cpp'));
}

function chooseFile(page: Page, name: string, buffer: Buffer): Promise<void> {
  return page
    .getByLabel('Chọn tệp bài làm')
    .setInputFiles({ name, mimeType: 'text/x-c++src', buffer });
}

async function pickAssignment(page: Page): Promise<void> {
  await page.getByRole('combobox', { name: 'Bài tập lớn' }).click();
  await page.getByRole('option', { name: assignment.title }).click();
}

async function submit(page: Page, code: Buffer): Promise<void> {
  await chooseFile(page, 'charging.cpp', code);
  await page.getByRole('button', { name: 'Kiểm tra bài' }).click();
}

const history = (page: Page) =>
  page.getByRole('list', { name: 'Các lần kiểm tra trước' }).getByRole('listitem');
const result = (page: Page) => page.getByRole('region', { name: 'Kết quả' });

test.describe('student', () => {
  test.beforeEach(async ({ page }) => {
    const { courseId } = await seedCourse(MONGODB_URI);
    const lecturer = savedCookies('lecture');
    assignment = await seedOpenAssignment(API_URL, lecturer, courseId);
    await seedSelfCheck(API_URL, lecturer, assignment.assignmentId);
    const student = await seedUser(API_URL, MONGODB_URI, 'student');
    await page.context().addCookies(student.cookies);
  });

  test('student sees a failing public test and carries it to the chat', async ({ page }) => {
    const chatPosts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().startsWith(`${API_URL}/chat/`)) chatPosts.push(r.url());
    });

    await page.goto('/chat');
    await page.locator('header').getByText('Sinh viên', { exact: true }).hover();
    await page.getByRole('menuitem', { name: 'Tự kiểm tra bài' }).click();
    await page.waitForURL('**/self-check');
    await pickAssignment(page);
    await expect(page.getByText('Còn 10/10 lượt hôm nay')).toBeVisible();
    await submit(page, solution('faults/out-peak-boundary'));

    await expect(result(page).getByText('Biên dịch: Thành công')).toBeVisible({
      timeout: CHECK_TIMEOUT,
    });
    await expect(page.getByText('Còn 9/10 lượt hôm nay')).toBeVisible();
    const failed = result(page)
      .getByRole('listitem')
      .filter({ hasText: 'Sai kết quả' })
      .first();
    await expect(failed.getByText(/^Khác lần đầu ở dòng \d+$/)).toBeVisible();
    const caseName = (await failed.locator('span').first().textContent())!;
    await failed.getByRole('button', { name: 'Hỏi chatbot về lỗi này' }).click();

    await page.waitForURL('**/chat');
    await page.getByRole('button', { name: LLM_CONSENT_VI.accept }).click();
    await expect(page.getByRole('combobox', { name: 'Bài tập lớn' })).toContainText(
      assignment.title,
    );
    await expect(page.getByRole('textbox', { name: 'Câu hỏi' })).toHaveValue(
      new RegExp(`không đạt test "${caseName}" của nhóm "Ví dụ trong đề": Sai kết quả`),
    );
    expect(chatPosts).toEqual([]);
  });

  test('reference solution passes and a repeat is reused', async ({ page }) => {
    await page.goto('/self-check');
    await pickAssignment(page);
    await submit(page, solution('reference'));
    await expect(result(page).getByText('Đạt 4/4 test')).toBeVisible({ timeout: CHECK_TIMEOUT });
    await expect(result(page).getByText('Quy định: Đạt')).toBeVisible();
    await expect(page.getByText('Còn 9/10 lượt hôm nay')).toBeVisible();

    await submit(page, solution('reference'));
    await expect(
      page.getByText('Bài này giống lần trước nên dùng lại kết quả, không trừ lượt.'),
    ).toBeVisible();
    await expect(result(page).getByText('Đạt 4/4 test')).toBeVisible();
    await page.reload();
    await pickAssignment(page);
    await expect(page.getByText('Còn 9/10 lượt hôm nay')).toBeVisible();
    await expect(history(page)).toHaveCount(1);
    await expect(history(page)).toContainText('4/4 test');
  });

  test('link error names the missing function', async ({ page }) => {
    // Biên dịch qua từng tệp nhưng thiếu mọi hàm: chỉ trình liên kết (ld) của image thấy lỗi.
    await page.goto('/self-check');
    await pickAssignment(page);
    await submit(page, Buffer.from('#include "charging.h"\n'));
    await expect(result(page).getByText('Biên dịch: Lỗi biên dịch')).toBeVisible({
      timeout: CHECK_TIMEOUT,
    });
    await expect(result(page).locator('pre')).toContainText(
      /undefined reference to `readSessions\(/,
    );
    await result(page).getByRole('button', { name: 'Hỏi chatbot về lỗi này' }).click();
    await page.waitForURL('**/chat');
    await page.getByRole('button', { name: LLM_CONSENT_VI.accept }).click();
    await expect(page.getByRole('textbox', { name: 'Câu hỏi' })).toHaveValue(
      /không biên dịch được: undefined reference to `readSessions\(/,
    );
  });

  test('file outside the list is refused', async ({ page }) => {
    const posts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/submissions')) posts.push(r.url());
    });
    await page.goto('/self-check');
    await pickAssignment(page);
    await chooseFile(page, 'main.cpp', Buffer.from('int main() {}\n'));
    await page.getByRole('button', { name: 'Kiểm tra bài' }).click();
    await expect(
      page.getByText('Tệp main.cpp không nằm trong danh sách phải nộp.'),
    ).toBeVisible();
    await expect(page.getByText('Còn 10/10 lượt hôm nay')).toBeVisible();
    expect(posts).toEqual([]);
  });
});

test('lecturer configures the self-check in the dashboard', async ({ page }) => {
  const { courseId } = await seedCourse(MONGODB_URI);
  const lecturer = savedCookies('lecture');
  const { assignmentId } = await seedOpenAssignment(API_URL, lecturer, courseId);
  await page.context().addCookies(lecturer);
  await page.goto(`/dashboard/assignment/${assignmentId}`);
  const card = (title: string) =>
    page
      .locator('.ant-card')
      .filter({ has: page.locator('.ant-card-head-title', { hasText: new RegExp(`^${title}$`) }) });
  const zipOf = (dir: string, name: string) => ({
    name,
    mimeType: 'application/zip',
    buffer: zipDirectory(path.join(SAMPLE_FIXTURES_DIR, dir)),
  });

  const config = card('Tự kiểm tra');
  await expect(config.getByText('Chưa đủ cấu hình')).toBeVisible();
  const command = config.getByLabel('Lệnh biên dịch');
  await command.fill('clang++ -o charging main.cpp charging.cpp');
  await config.getByLabel('Tệp phải nộp').fill('charging.cpp');
  await config.getByLabel('Tệp phải nộp').press('Enter');
  await config.getByRole('button', { name: 'Lưu' }).click();
  await expect(config.getByRole('alert')).toContainText('g++');
  await command.fill(SAMPLE_COMPILE_COMMAND);
  await config.getByRole('button', { name: 'Lưu' }).click();
  await expect(config.getByText('Sẵn sàng')).toBeVisible();

  const starter = card('Bộ khởi đầu');
  await starter.locator('input[type="file"]').setInputFiles(zipOf('sample-starter', 'initial.zip'));
  await expect(starter.getByText(/phiên bản 1 · /)).toBeVisible();

  const groups = card('Nhóm test');
  await groups.getByRole('button', { name: 'Thêm nhóm test' }).click();
  const form = page.getByRole('dialog').filter({ hasText: 'Thêm nhóm test' });
  // Theo class: antd có lúc để sót biểu tượng "loading" (rộng 0) trong tên của nút sau khi gửi xong.
  const add = form.locator('.ant-modal-footer .ant-btn-primary');
  // Màn hình hẹp: thanh bên không được che mép trái của hộp thoại (chờ đủ lâu cho thông báo nổi tắt).
  await page.setViewportSize({ width: 390, height: 844 });
  await form.getByLabel('Tên nhóm').click({ position: { x: 5, y: 5 }, timeout: 15_000 });
  await page.setViewportSize({ width: 1280, height: 720 });
  await form.getByLabel('Tên nhóm').fill('Ví dụ trong đề');
  // Không có thư mục cases/: server từ chối, hộp thoại giữ nguyên những gì đã nhập.
  await form.locator('input[type="file"]').setInputFiles(zipOf('sample-starter', 'sai.zip'));
  await add.click();
  await expect(form.locator('.ant-alert-error')).toBeVisible();
  await form
    .locator('input[type="file"]')
    .setInputFiles(zipOf('sample-tests/public-io', 'public-io.zip'));
  await add.click();
  await expect(form).toBeHidden();
  const row = groups.locator('tr.ant-table-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(SAMPLE_COMPILE_COMMAND);
  await expect(row).toContainText('public-io.zip');

  await row.getByRole('button', { name: 'Sửa' }).click();
  const edit = page.getByRole('dialog').filter({ hasText: 'Sửa nhóm test' });
  await edit.getByLabel('Tên nhóm').fill('Ví dụ đã đổi tên');
  await edit.getByRole('button', { name: 'Lưu' }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText('Ví dụ đã đổi tên');

  await row.getByRole('button', { name: 'Thay tệp' }).click();
  const replace = page.getByRole('dialog').filter({ hasText: 'Thay tệp của nhóm' });
  await replace
    .locator('input[type="file"]')
    .setInputFiles(zipOf('sample-tests/public-io', 'public-io-2.zip'));
  await expect(replace).toBeHidden();
  await expect(row).toContainText('public-io-2.zip');

  await row.getByRole('button', { name: 'Xoá' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xoá' }).click();
  await expect(groups.getByText('Chưa có nhóm test nào.')).toBeVisible();
});
// Không dọn container ở đây: `runner` tự xoá container, volume của mình (kiểm theo e2e/README.md).
