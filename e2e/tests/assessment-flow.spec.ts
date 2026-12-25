import path from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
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

// Nhãn trạng thái: dòng thông báo sau mỗi thao tác hiện cùng chữ.
const statusTag = (page: Page, label: string) =>
  page.locator('.ant-tag').getByText(label, { exact: true });

const outcomeRow = (scope: Page | Locator, code: string) =>
  scope.getByRole('row', { name: code });

// Chọn mức, lưu, duyệt, công bố như giảng viên làm trên màn duyệt. `cdr1`: mức đạt CĐR1 phải hiện ngay
// sau khi lưu. `stillReceived` chạy sau khi lưu và sau khi duyệt: sinh viên chưa được thấy gì mới.
async function gradeAndRelease(
  page: Page,
  { level, cdr1, stillReceived }: { level: number; cdr1: string; stillReceived: () => Promise<void> },
): Promise<void> {
  // Hộp thoại vừa đóng trả focus về nút cũ sau hơn 100 ms: danh sách mở đúng lúc đó bị đóng lại, nên mở lại.
  await expect(async () => {
    await reviewCard(page).getByLabel('Mức của R1').click({ timeout: 2_000 });
    await page
      .locator('.ant-select-item-option')
      .filter({ hasText: `Mức ${level}:` })
      .click({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  // Theo đuôi: antd có lúc để sót biểu tượng "loading" (rộng 0) trong tên của nút sau khi gửi xong.
  await page.getByRole('button', { name: /Lưu$/ }).click();
  await expect(page.getByText('Không có thay đổi')).toBeVisible();
  await expect(outcomeRow(page, 'CĐR1')).toContainText(cdr1);
  await stillReceived();
  await page.getByRole('button', { name: 'Đánh dấu đã duyệt' }).click();
  await expect(statusTag(page, 'Đã duyệt')).toBeVisible();
  await stillReceived();
  await page.getByRole('button', { name: 'Công bố', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Công bố báo cáo' }).click();
  await expect(statusTag(page, 'Đã công bố')).toBeVisible();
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
    // Gợi ý chuẩn đầu ra đi từ `ai-worker` qua kết quả job tới backend; lưu chuẩn đầu ra không làm mất nó.
    const { suggestedOutcomes } = JSON.parse(
      await bodyOf(lecturerApi, `/assignments/${assignmentId}/outcomes`),
    );
    expect(suggestedOutcomes.map((outcome: { code: string }) => outcome.code)).toEqual([
      'CĐR1',
      'CĐR2',
      'CĐR3',
    ]);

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
    const receivedList = await bodyOf(studentApi, listUrl);
    expectNothingHidden(receivedList);
    const [{ id: submissionId }] = JSON.parse(receivedList);
    const submissionUrl = `/submissions/${submissionId}`;
    const received = await bodyOf(studentApi, submissionUrl);
    expect(JSON.parse(received).report).toBeNull();
    expectNothingHidden(received);
    const stillReceived = async () => {
      expect(await bodyOf(studentApi, submissionUrl)).toBe(received);
      expect(await bodyOf(studentApi, listUrl)).toBe(receivedList);
    };
    await lecturerPage.goto(`/dashboard/assignment/${assignmentId}/assessments`);
    const row = lecturerPage.locator('tr.ant-table-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Bản nháp', { timeout: GRADING_TIMEOUT });

    // 3. Đã chấm xong mà chưa công bố: sinh viên vẫn nhận đúng thân cũ.
    const [item] = JSON.parse(await bodyOf(lecturerApi, listUrl.replace('&mine=true', '')));
    const assessmentUrl = `/assessments/${item.assessmentId}`;
    await stillReceived();
    await page.reload();
    await expect(mine).toContainText('Đã nhận');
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
    await expect(
      reviewCard(lecturerPage).getByRole('button', { name: /^charging\.cpp, dòng \d+$/ }),
    ).not.toHaveCount(0);
    // CĐR1 gộp R1 và S1 cùng trọng số; S1 là 50% (lời giải mẫu vượt ngưỡng độ phức tạp), nên với R1 ở
    // mức 2, 3, 1 thì CĐR1 là 58%, 75%, 41% (hiển thị làm tròn xuống).
    await expect(outcomeRow(lecturerPage, 'CĐR1')).toContainText('58%');
    const hiddenGroup = lecturerPage
      .locator('details')
      .filter({ hasText: hidden.hiddenGroupName });
    await expect(hiddenGroup.getByText(hidden.hiddenCaseName)).toBeHidden();
    await hiddenGroup.locator('summary').click();
    await expect(hiddenGroup.getByText(hidden.hiddenCaseName)).toBeVisible();
    await expect(
      lecturerPage.getByRole('button', { name: 'Công bố', exact: true }),
    ).toBeDisabled();
    await gradeAndRelease(lecturerPage, { level: 3, cdr1: '75%', stillReceived });

    // 5. Báo cáo của sinh viên: đủ chuẩn đầu ra và tiêu chí, không lộ nhóm ẩn, không có điểm tổng.
    await page.getByRole('button', { name: 'Làm mới' }).click();
    await mine.getByRole('link', { name: 'Xem báo cáo' }).click();
    await page.waitForURL(`**/submission/${submissionId}`);
    const outcomes = page.getByRole('table', { name: 'Chuẩn đầu ra' });
    for (const code of ['CĐR1', 'CĐR2', 'CĐR3', 'L.O.1', 'L.O.2', 'L.O.3']) {
      await expect(outcomes.getByRole('cell', { name: code, exact: true })).toBeVisible();
    }
    await expect(outcomeRow(outcomes, 'CĐR1')).toContainText('75%');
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
    await expect(statusTag(lecturerPage, 'Đã duyệt')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Làm mới' })).toBeVisible();
    await expect(outcomes).toHaveCount(0);
    await stillReceived();

    await gradeAndRelease(lecturerPage, { level: 1, cdr1: '41%', stillReceived });
    await page.reload();
    await expect(reportCard(page, REVIEW_CRITERION)).toContainText('33%');
    await expect(reportCard(page, REVIEW_CRITERION)).not.toContainText('100%');
    await expect(outcomeRow(outcomes, 'CĐR1')).toContainText('41%');
    const { releases } = JSON.parse(await bodyOf(lecturerApi, assessmentUrl));
    expect(releases).toHaveLength(2);
  } finally {
    await lecturerContext.close();
    await studentApi.dispose();
    await lecturerApi.dispose();
  }
});
