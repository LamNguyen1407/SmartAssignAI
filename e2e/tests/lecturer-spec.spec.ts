import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ObjectId } from 'mongodb';
import {
  ASSIGNMENT_STATUS_LABELS,
  INGEST_STATUS_LABELS,
} from '../../frontend/src/const/assignment-labels';
import { INGEST_ERROR_TEXT } from '../../frontend/src/const/ingest-codes';
import {
  API_URL,
  MONGODB_URI,
  SAMPLE_SPEC_DIR,
  apiAs,
  authFile,
  createAssignment,
  randomHex,
  savedCookies,
  seedCourse,
  seedOpenAssignment,
  withDb,
} from '../support/seed';

const INGEST_TIMEOUT = 60_000;
const UNSUPPORTED_FORMAT = 'Chỉ nhận tệp PDF, DOCX, MD hoặc TXT.';

test.use({ storageState: authFile('lecture') });

let course: { courseId: string; name: string };

test.beforeEach(async () => {
  course = await seedCourse(MONGODB_URI);
});

// Select của antd chỉ dựng các mục đang nhìn thấy (danh sách ảo): cuộn tới khi thấy môn cần chọn.
async function pickCourse(page: Page, name: string): Promise<void> {
  await page.getByRole('dialog').getByLabel('Môn học').click();
  const dropdown = page.locator('.ant-select-dropdown:visible');
  const option = dropdown.locator('.ant-select-item-option', { hasText: name });
  await expect(async () => {
    if ((await option.count()) === 0) {
      await dropdown
        .locator('.ant-select-dropdown-list-holder')
        .evaluate((el) => el.scrollBy(0, el.clientHeight / 2));
    }
    await expect(option).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await option.click();
}

// Trang còn ô chọn tệp của bộ khởi đầu (M4).
function specFileInput(page: Page) {
  return page.locator('.ant-card', { hasText: 'Tải đề lên' }).locator('input[type="file"]');
}

function versionRow(page: Page, filename: string) {
  return page.locator('tr.ant-table-row', { hasText: filename });
}

test('creates an assignment, ingests the spec and opens it to students', async ({ page }) => {
  const title = `Trạm sạc xe điện ${randomHex(6)}`;

  await page.goto('/dashboard/assignment');
  await page.getByRole('button', { name: 'Tạo bài tập lớn' }).click();
  const dialog = page.getByRole('dialog');
  await pickCourse(page, course.name);
  await dialog.getByLabel('Học kỳ').fill('HK251');
  await dialog.getByLabel('Bài số').fill('1');
  await dialog.getByLabel('Tiêu đề').fill(title);
  await dialog.getByRole('button', { name: 'Tạo' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('link', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  const fileInput = specFileInput(page);
  await fileInput.setInputFiles(path.join(SAMPLE_SPEC_DIR, 'spec.md'));
  const row = versionRow(page, 'spec.md');
  await expect(row).toContainText(INGEST_STATUS_LABELS.ready, { timeout: INGEST_TIMEOUT });

  await row.getByRole('button', { name: 'Xem trước' }).click();
  // Drawer của antd không gắn tiêu đề làm tên của dialog: lọc theo chữ.
  const drawer = page.getByRole('dialog').filter({ hasText: 'Xem trước phiên bản đề' });
  await expect(drawer).toContainText('3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe');
  await drawer.getByRole('button', { name: 'Xác nhận phiên bản này' }).click();
  await expect(drawer).toBeHidden();

  const open = page.getByRole('button', { name: 'Mở cho sinh viên' });
  await expect(open).toBeEnabled();
  await open.click();
  await expect(page.locator('.ant-descriptions')).toContainText(ASSIGNMENT_STATUS_LABELS.open);

  await fileInput.setInputFiles({
    name: 'spec.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from('not a presentation'),
  });
  await expect(page.getByText(UNSUPPORTED_FORMAT)).toBeVisible();
  await expect(page.locator('tr.ant-table-row')).toHaveCount(1);
});

test('deletes a non-current version everywhere', async ({ page }) => {
  const { assignmentId } = await seedOpenAssignment(API_URL, savedCookies('lecture'), course.courseId);

  await page.goto(`/dashboard/assignment/${assignmentId}`);
  await specFileInput(page).setInputFiles(path.join(SAMPLE_SPEC_DIR, 'spec.txt'));
  const row = versionRow(page, 'spec.txt');
  await expect(row).toContainText(INGEST_STATUS_LABELS.ready, { timeout: INGEST_TIMEOUT });

  const version = await withDb(MONGODB_URI, (db) =>
    db
      .collection('documentfiles')
      .findOne({ assignmentId: new ObjectId(assignmentId), version: 2 }),
  );
  expect(version).not.toBeNull();
  const documentId = version!._id.toHexString();
  const storageId = new ObjectId(String(version!.storageId));
  const byDocument = { documentId: { $in: [documentId, new ObjectId(documentId)] } };
  const leftovers = () =>
    withDb(MONGODB_URI, async (db) => ({
      kbpages: await db.collection('kbpages').countDocuments(byDocument),
      kbchunks: await db.collection('kbchunks').countDocuments(byDocument),
      files: await db.collection('documents.files').countDocuments({ _id: storageId }),
    }));
  const before = await leftovers();
  expect(before.kbpages).toBeGreaterThan(0);
  expect(before.kbchunks).toBeGreaterThan(0);
  expect(before.files).toBe(1);

  await row.getByRole('button', { name: 'Xoá' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xoá' }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(leftovers).toEqual({ kbpages: 0, kbchunks: 0, files: 0 });
});

test('shows the reason when a pdf has no text layer', async ({ page }) => {
  const api = await apiAs(API_URL, savedCookies('lecture'));
  const { assignmentId } = await createAssignment(
    api,
    course.courseId,
    `Bài PDF trắng ${randomHex(6)}`,
  );
  await api.dispose();

  await page.setContent('<html><body></body></html>');
  const pdf = await page.pdf();

  await page.goto(`/dashboard/assignment/${assignmentId}`);
  await specFileInput(page)
    .setInputFiles({ name: 'blank.pdf', mimeType: 'application/pdf', buffer: pdf });
  const row = versionRow(page, 'blank.pdf');
  await expect(row).toContainText(INGEST_STATUS_LABELS.failed, { timeout: INGEST_TIMEOUT });
  await expect(row).toContainText(INGEST_ERROR_TEXT.no_text_layer);
  await expect(row.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
});
