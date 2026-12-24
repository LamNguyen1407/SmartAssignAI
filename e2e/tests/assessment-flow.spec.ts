import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { LLM_CONSENT_VI } from '../../frontend/src/const/llmConsent';
import {
  API_URL,
  MONGODB_URI,
  SAMPLE_FIXTURES_DIR,
  apiAs,
  expectOk,
  savedCookies,
  seedAssessmentAssignment,
  seedCourse,
  seedOpenAssignment,
  seedUser,
} from '../support/seed';

// Hai tiến trình lần lượt nhận job (S1–S4 rồi S5–S6), sau đó trang giảng viên tự hỏi lại mỗi 5 s.
const GRADING_TIMEOUT = 180_000;
const REFERENCE = path.join(SAMPLE_FIXTURES_DIR, 'sample-solutions', 'reference', 'charging.cpp');
const REVIEW_CRITERION = 'Phân rã hàm';

async function bodyOf(api: APIRequestContext, url: string): Promise<string> {
  const res = await api.get(url);
  await expectOk(res, `GET ${url.replace(/[0-9a-f]{24}/g, ':id')}`);
  return res.text();
}

const reviewCard = (page: Page) => page.getByRole('region', { name: /^R1 · / });
const reportCard = (page: Page, title: string) =>
  page.locator('[data-slot="card"]').filter({ has: page.getByRole('heading', { name: title }) });

// Chọn mức, lưu, duyệt, công bố như giảng viên làm trên màn duyệt.
async function gradeAndRelease(page: Page, level: number): Promise<void> {
  await reviewCard(page).getByLabel('Mức của R1').click();
  await page.locator('.ant-select-item-option').filter({ hasText: `Mức ${level}:` }).click();
  // Theo đuôi: antd có lúc để sót biểu tượng "loading" (rộng 0) trong tên của nút sau khi gửi xong.
  await page.getByRole('button', { name: /Lưu$/ }).click();
  await expect(page.getByText('Không có thay đổi')).toBeVisible();
  await page.getByRole('button', { name: 'Đánh dấu đã duyệt' }).click();
  await expect(page.getByText('Đã duyệt', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Công bố', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Công bố báo cáo' }).click();
  await expect(page.getByText('Đã công bố', { exact: true })).toBeVisible();
}

test('student submission reaches a released report', async ({ page, browser }) => {
  test.setTimeout(420_000);
  const { courseId } = await seedCourse(MONGODB_URI);
  const lecturerCookies = savedCookies('lecture');
  const { assignmentId } = await seedOpenAssignment(API_URL, lecturerCookies, courseId);
  const hidden = await seedAssessmentAssignment(API_URL, lecturerCookies, courseId, assignmentId);
  const student = await seedUser(API_URL, MONGODB_URI, 'student');
  await page.context().addCookies(student.cookies);
  const studentApi = await apiAs(API_URL, student.cookies);
  const lecturerApi = await apiAs(API_URL, lecturerCookies);
  const lecturerContext = await browser.newContext();
  await lecturerContext.addCookies(lecturerCookies);
  const lecturerPage = await lecturerContext.newPage();

  const expectNothingHidden = (text: string) => {
    expect(text).not.toContain(hidden.hiddenGroupName);
    expect(text).not.toContain(hidden.hiddenCaseName);
  };

  try {
    // 1. Đồng ý rồi nộp.
    await page.goto(`/assignment/${assignmentId}/assessment`);
    await page.getByRole('button', { name: LLM_CONSENT_VI.accept }).click();
    await page.getByLabel('Chọn tệp bài làm').setInputFiles(REFERENCE);
    await page.getByRole('button', { name: 'Nộp để đánh giá' }).click();
    const mine = page
      .getByRole('list', { name: 'Bài đã nộp để đánh giá' })
      .getByRole('listitem');
    await expect(mine).toHaveCount(1);
    await expect(mine).toContainText('Bài được tính');

    // 2. Sinh viên chỉ thấy "đã nhận"; giảng viên chờ tới bản nháp mà không tải lại trang.
    await expect(mine).toContainText('Đã nhận');
    const listUrl = `/assignments/${assignmentId}/submissions?mode=assessment&mine=true`;
    const [{ id: submissionId }] = JSON.parse(await bodyOf(studentApi, listUrl));
    const submissionUrl = `/submissions/${submissionId}`;
    const received = await bodyOf(studentApi, submissionUrl);
    await lecturerPage.goto(`/dashboard/assignment/${assignmentId}/assessments`);
    const row = lecturerPage.locator('tr.ant-table-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Bản nháp', { timeout: GRADING_TIMEOUT });

    // 3. Đã chấm xong mà chưa công bố: sinh viên vẫn nhận đúng thân cũ.
    const [item] = JSON.parse(await bodyOf(lecturerApi, listUrl.replace('&mine=true', '')));
    const assessmentUrl = `/assessments/${item.assessmentId}`;
    const beforeRelease = await bodyOf(studentApi, submissionUrl);
    expect(beforeRelease).toBe(received);
    expect(JSON.parse(beforeRelease).report).toBeNull();
    expectNothingHidden(beforeRelease);
    expectNothingHidden(await bodyOf(studentApi, listUrl));
    expect((await studentApi.get(assessmentUrl)).status()).toBe(404);

    // 4. Giảng viên xem bằng chứng, sửa mức, duyệt, công bố.
    const opened = lecturerPage.waitForResponse(
      (r) => r.url() === `${API_URL}${assessmentUrl}` && r.request().method() === 'GET',
    );
    await row.getByRole('link').click();
    const draft = await (await opened).json();
    expect(draft.evidence.static.cppcheck.status).toBe('ok');
    expect(draft.review.status).toBe('done');
    await expect(reviewCard(lecturerPage)).toContainText('AI chọn Mức 2');
    const hiddenGroup = lecturerPage
      .locator('details')
      .filter({ hasText: hidden.hiddenGroupName });
    await expect(hiddenGroup.getByText(hidden.hiddenCaseName)).toBeHidden();
    await hiddenGroup.locator('summary').click();
    await expect(hiddenGroup.getByText(hidden.hiddenCaseName)).toBeVisible();
    await expect(
      lecturerPage.getByRole('button', { name: 'Công bố', exact: true }),
    ).toBeDisabled();
    await gradeAndRelease(lecturerPage, 3);

    // 5. Báo cáo của sinh viên: đủ chuẩn đầu ra và tiêu chí, không lộ nhóm ẩn, không có điểm tổng.
    await page.getByRole('button', { name: 'Làm mới' }).click();
    await mine.getByRole('link', { name: 'Xem báo cáo' }).click();
    await page.waitForURL(`**/submission/${submissionId}`);
    const outcomes = page.getByRole('table', { name: 'Chuẩn đầu ra' });
    for (const code of ['CĐR1', 'CĐR2', 'CĐR3', 'L.O.1', 'L.O.2', 'L.O.3']) {
      await expect(outcomes.getByRole('cell', { name: code, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('heading', { level: 3 })).toHaveText(
      draft.criteria.map((criterion: { title: string }) => criterion.title),
    );
    expect(draft.criteria).toHaveLength(3);
    await expect(reportCard(page, REVIEW_CRITERION)).toContainText('100%');
    await expect(page.getByText(/^Nhóm test ẩn: \d+\/\d+ test đạt$/)).toBeVisible();
    const reportText = await page.locator('body').innerText();
    expectNothingHidden(reportText);
    expect(reportText.toLowerCase()).not.toContain('tổng điểm');
    expectNothingHidden(await bodyOf(studentApi, submissionUrl));

    // 6. Bản đã công bố không sửa trực tiếp được; rút lại, sửa, công bố lại.
    const { revision } = JSON.parse(await bodyOf(lecturerApi, assessmentUrl));
    const refused = await lecturerApi.patch(assessmentUrl, {
      data: { revision, criteria: [{ code: 'R1', lecturerLevel: 0 }] },
    });
    expect(refused.status()).toBe(409);
    expect((await refused.json()).code).toBe('assessment_released');

    await lecturerPage.getByRole('button', { name: 'Rút lại công bố' }).click();
    await lecturerPage
      .getByRole('dialog')
      .getByRole('button', { name: 'Rút lại', exact: true })
      .click();
    await expect(lecturerPage.getByText('Đã duyệt', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Làm mới' })).toBeVisible();
    await expect(outcomes).toHaveCount(0);
    expect(await bodyOf(studentApi, submissionUrl)).toBe(received);

    await gradeAndRelease(lecturerPage, 1);
    await page.reload();
    await expect(reportCard(page, REVIEW_CRITERION)).toContainText('33%');
    await expect(reportCard(page, REVIEW_CRITERION)).not.toContainText('100%');
    const { releases } = JSON.parse(await bodyOf(lecturerApi, assessmentUrl));
    expect(releases).toHaveLength(2);
  } finally {
    await lecturerContext.close();
    await studentApi.dispose();
    await lecturerApi.dispose();
  }
});
