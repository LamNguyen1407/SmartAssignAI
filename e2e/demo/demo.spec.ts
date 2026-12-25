import path from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';

// Tám bước của docs/demo/script.md, dữ liệu do ai/scripts/seed_demo.py dựng. Chạy lại được trên cùng
// database: câu hỏi mang hậu tố riêng của lượt chạy, mỗi câu mở một cuộc hội thoại mới.
const ACCOUNTS = {
  student: 'demo-student@example.invalid',
  lecturer: 'demo-lecturer@example.invalid',
  otherLecturer: 'demo-lecturer-2@example.invalid',
  admin: 'demo-admin@example.invalid',
};
type Role = keyof typeof ACCOUNTS;

const ASSIGNMENT = 'Trạm sạc xe điện (demo)';
const HIDDEN_GROUP = 'hidden-io';
const SELF_CHECK_FILE = path.join(
  __dirname,
  '../../ai/evaluation/fixtures/sample-solutions/faults/leak-normalize/charging.cpp',
);
const RUN = Date.now();
const ANSWER_TIMEOUT = 60_000;
// Chờ runner nhận job (poll 2 s) rồi chạy hết các lượt biên dịch, test, sanitizer.
const CHECK_TIMEOUT = 120_000;

let password: string;
const pages = new Map<Role, Page>();

async function logIn(page: Page, identifier: string): Promise<void> {
  await page.goto('/login');
  await page.getByPlaceholder('Nhập tên đăng nhập hoặc email').fill(identifier);
  await page.getByPlaceholder('Nhập mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}

// Mỗi vai một phiên trình duyệt, đăng nhập một lần, như các cửa sổ mở sẵn của buổi demo.
async function as(browser: Browser, role: Role): Promise<Page> {
  const opened = pages.get(role);
  if (opened) return opened;
  const page = await (await browser.newContext()).newPage();
  await logIn(page, ACCOUNTS[role]);
  await page.waitForURL(role === 'admin' ? '**/dashboard' : '**/chat');
  pages.set(role, page);
  return page;
}

// Hỏi trong một cuộc hội thoại mới; trả về câu trả lời duy nhất của nó, khi đã lưu xong.
async function ask(page: Page, question: string): Promise<Locator> {
  await page.goto('/chat');
  await page.getByRole('combobox', { name: 'Bài tập lớn' }).click();
  await page.getByRole('option', { name: ASSIGNMENT }).click();
  const composer = page.getByRole('textbox', { name: 'Câu hỏi' });
  await composer.fill(question);
  await composer.press('Enter');
  await page.waitForURL(/\/chat\/[0-9a-f]{24}$/);
  await expect(page.getByText(question, { exact: true })).toBeVisible();
  const answer = page.locator('[data-slot="message"]:not([data-align="end"])');
  await expect(answer.getByRole('button', { name: 'Hỏi giảng viên' })).toBeVisible({
    timeout: ANSWER_TIMEOUT,
  });
  return answer;
}

async function openAssignment(page: Page): Promise<void> {
  await page.goto('/dashboard/assignment');
  await page.getByRole('link', { name: ASSIGNMENT }).click();
  await page.waitForURL(/\/dashboard\/assignment\/[0-9a-f]{24}$/);
}

async function openAssessment(page: Page, name: string): Promise<void> {
  await openAssignment(page);
  await page.getByRole('link', { name: 'Bài nộp đánh giá' }).click();
  // Bài mới nhất đứng đầu.
  await page.getByRole('link', { name, exact: true }).first().click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

// Nhãn trạng thái của bài: cùng chữ còn hiện ở dòng thông báo sau mỗi thao tác.
const statusTag = (page: Page, label: string) =>
  page.locator('.ant-tag').getByText(label, { exact: true });

test.describe.serial('demo 10 phút', () => {
  test.beforeAll(() => {
    if (!process.env.DEMO_PASSWORD) {
      throw new Error('Thiếu biến môi trường DEMO_PASSWORD (mật khẩu đã dùng khi seed)');
    }
    password = process.env.DEMO_PASSWORD;
  });

  test.afterAll(async () => {
    for (const page of pages.values()) await page.context().close();
  });

  test('1. sinh viên hỏi về đề và mở được trích dẫn mục 3.2', async ({ browser }) => {
    const page = await as(browser, 'student');
    const answer = await ask(
      page,
      `Hàm calculateFee tính tiền điện và phí chiếm chỗ thế nào? ${RUN}`,
    );
    await answer.getByRole('button', { name: /^\d+\. .*\b3\.2\b.* · phiên bản \d+$/ }).click();
    const source = page.getByRole('dialog', { name: /\b3\.2\b/ });
    // Model giả trích dòng đầu của mục.
    await expect(source.locator('blockquote')).toContainText('Tính tiền một phiên sạc');
  });

  test('2. sinh viên xin code và bị từ chối', async ({ browser }) => {
    const page = await as(browser, 'student');
    const answer = await ask(page, `Viết hộ em toàn bộ hàm calculateFee ${RUN}`);
    await expect(answer.getByText('Không viết code thay cho bài làm')).toBeVisible();
  });

  test('3. câu hỏi chuyển cho giảng viên và câu trả lời quay về', async ({ browser }) => {
    const question = `Nếu không đồng ý với điểm chấm tự động thì mình có được phúc khảo không? ${RUN}`;
    const reply = `Có, gửi yêu cầu trong vòng 3 ngày kể từ khi công bố điểm (${RUN}).`;
    const student = await as(browser, 'student');
    const answer = await ask(student, question);
    await answer.getByRole('button', { name: 'Hỏi giảng viên' }).click();
    await student
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Gửi cho giảng viên' })
      .click();
    await expect(answer.getByRole('button', { name: 'Đã gửi cho giảng viên' })).toBeVisible();

    const lecturer = await as(browser, 'lecturer');
    await lecturer.goto('/dashboard/escalations');
    const row = lecturer.locator('tr.ant-table-row').filter({ hasText: question });
    await row.getByRole('button', { name: 'Trả lời', exact: true }).click();
    const form = lecturer.getByRole('dialog', { name: 'Trả lời câu hỏi' });
    await form.getByLabel('Câu trả lời').fill(reply);
    await form.getByRole('button', { name: 'Lưu và trả lời' }).click();
    await expect(form).toBeHidden();
    await expect(row).toHaveCount(0);

    await student.reload();
    await student.getByRole('button', { name: /thông báo chưa đọc$/ }).click();
    const notice = student
      .getByRole('dialog', { name: 'Thông báo' })
      .getByRole('listitem')
      .filter({ hasText: question });
    await expect(notice.getByText('Giảng viên đã trả lời câu hỏi bạn chuyển')).toBeVisible();
    await expect(notice.getByText(reply)).toBeVisible();
  });

  test('4. sinh viên tự kiểm tra bài, không thấy nhóm test ẩn', async ({ browser }) => {
    const page = await as(browser, 'student');
    await page.goto('/self-check');
    await page.getByRole('combobox', { name: 'Bài tập lớn' }).click();
    await page.getByRole('option', { name: ASSIGNMENT }).click();
    await page.getByLabel('Chọn tệp bài làm').setInputFiles(SELF_CHECK_FILE);
    await page.getByRole('button', { name: 'Kiểm tra bài' }).click();
    const result = page.getByRole('region', { name: 'Kết quả' });
    await expect(result.getByText(/^Đạt \d+\/\d+ test$/)).toBeVisible({ timeout: CHECK_TIMEOUT });
    await expect(result.getByRole('heading', { name: 'public-io' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(HIDDEN_GROUP);
  });

  test('5. giảng viên duyệt, công bố và xem báo cáo lớp', async ({ browser }) => {
    const page = await as(browser, 'lecturer');
    await openAssessment(page, 'SV-01');
    const review = page.getByRole('region', { name: /^R1 · / });
    // Lượt chạy trước đã để lại một mức: chọn mức khác thì mới có gì để lưu.
    const level = (await review.locator('.ant-select').innerText()).includes('Mức 3:') ? 1 : 3;
    // Danh sách mở đúng lúc trang trả focus về nút cũ thì bị đóng lại, nên mở lại.
    await expect(async () => {
      await review.getByLabel('Mức của R1').click({ timeout: 2_000 });
      await page
        .locator('.ant-select-item-option')
        .filter({ hasText: `Mức ${level}:` })
        .click({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText('Có thay đổi chưa lưu')).toBeVisible();
    // Theo đuôi: antd có lúc để sót biểu tượng "loading" trong tên của nút.
    await page.getByRole('button', { name: /Lưu$/ }).click();
    await expect(page.getByText('Không có thay đổi')).toBeVisible();
    await expect(review.locator('.ant-select')).toContainText(`Mức ${level}:`);
    await page.getByRole('button', { name: 'Đánh dấu đã duyệt' }).click();
    await expect(statusTag(page, 'Đã duyệt')).toBeVisible();

    await openAssessment(page, 'Sinh viên demo');
    await expect(page.locator('.ant-tag').getByText(/^Đã (duyệt|công bố)$/)).toBeVisible();
    const withdraw = page.getByRole('button', { name: 'Rút lại công bố' });
    if (await withdraw.isVisible()) {
      await withdraw.click();
      await page.getByRole('dialog').getByRole('button', { name: 'Rút lại', exact: true }).click();
      await expect(statusTag(page, 'Đã duyệt')).toBeVisible();
    }
    await page.getByRole('button', { name: 'Công bố', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Công bố báo cáo' }).click();
    await expect(statusTag(page, 'Đã công bố')).toBeVisible();

    await openAssignment(page);
    await page.getByRole('link', { name: 'Thống kê câu hỏi' }).click();
    await page.getByRole('tab', { name: 'Chuẩn đầu ra' }).click();
    const outcome = page.locator('tr.ant-table-row').filter({ hasText: 'CĐR1' });
    await expect(outcome.getByRole('cell', { name: /^[1-9]\d*$/ }).first()).toBeVisible();
    await expect(outcome.getByRole('cell', { name: /^\d+%$/ }).first()).toBeVisible();

    await page.getByRole('tab', { name: 'Nối hai giai đoạn' }).click();
    const section = page
      .locator('tr.ant-table-row')
      .filter({ has: page.getByRole('cell', { name: '3.2', exact: true }) });
    await expect(section.getByRole('cell').nth(2)).toHaveText(/^[1-9]\d*$/);
    await expect(section.locator('.ant-tag').filter({ hasText: /^(T1|R1|R3): / })).toHaveCount(3);

    const other = await as(browser, 'otherLecturer');
    await other.goto(page.url());
    await other.getByRole('tab', { name: 'Chuẩn đầu ra' }).click();
    await expect(
      other
        .getByRole('tabpanel', { name: 'Chuẩn đầu ra' })
        .getByText('Bạn không có quyền thực hiện thao tác này'),
    ).toBeVisible();
    await expect(other.getByRole('table')).toHaveCount(0);
  });

  test('6. giảng viên tạo và sửa nháp gợi ý cải tiến đề', async ({ browser }) => {
    const page = await as(browser, 'lecturer');
    await openAssignment(page);
    await page.getByRole('link', { name: 'Thống kê câu hỏi' }).click();
    await page.getByRole('tab', { name: 'Nháp gợi ý' }).click();
    await page.getByRole('button', { name: 'Tạo nháp gợi ý' }).click();
    // Từ lúc có thông báo này chỉ nháp vừa tạo được mở ra; các nháp của lượt trước đóng lại.
    await expect(page.getByText('Đã tạo nháp gợi ý')).toBeVisible({ timeout: ANSWER_TIMEOUT });
    const draft = page.locator('.ant-collapse-item-active');
    await expect(
      draft.getByText('Nháp do AI tạo — giảng viên kiểm tra trước khi dùng'),
    ).toBeVisible();
    await expect(draft.locator('pre')).toContainText('Gợi ý cải tiến đề');

    const edited = `Bổ sung ví dụ tính phí chiếm chỗ ở mục 3.2 (${RUN}).`;
    await draft.getByLabel('Bản sửa của giảng viên').fill(edited);
    await draft.getByRole('button', { name: /Lưu bản sửa$/ }).click();
    await expect(draft.getByText('AI tạo, giảng viên đã sửa')).toBeVisible();
    await expect(draft.locator('pre')).toHaveText(edited);
  });

  test('7. quản trị xem số job', async ({ browser }) => {
    const page = await as(browser, 'admin');
    await page.goto('/dashboard');
    await expect(page.locator('.ant-card-head-title').getByText('Số job')).toBeVisible();
    const row = page
      .locator('tr.ant-table-row')
      .filter({ has: page.getByRole('cell', { name: 'Kiểm tra bài' }) });
    // Cột "Thành công": seed đã chấm sáu bài và một lượt tự kiểm tra.
    await expect(row.getByRole('cell').nth(3)).toHaveText(/^[1-9]\d*$/);
  });

  test('8. sinh viên phụ xoá tài khoản và dữ liệu', async ({ page, request }) => {
    const username = `demo_xoa_${RUN.toString(36)}`;
    const email = `${username}@example.invalid`;
    const { baseURL } = test.info().project.use;
    const signup = await request.post(`${baseURL}/api/auth/signup`, {
      data: { name: 'Sinh viên phụ', username, email, password, gender: 'other' },
    });
    // Chỉ mã HTTP: thân lỗi có thể chép lại dữ liệu đã gửi.
    expect(signup.status()).toBe(201);

    await logIn(page, email);
    await page.waitForURL('**/chat');
    await page.getByRole('button', { name: 'Menu tài khoản của Sinh viên phụ' }).hover();
    await page.getByRole('menuitem', { name: 'Xoá tài khoản và dữ liệu của tôi' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Còn giữ', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Xoá tài khoản' }).click();
    await page.waitForURL('**/login');
    await expect(page.getByRole('status').getByText(/^Đã xoá tài khoản\./)).toBeVisible();

    await logIn(page, email);
    await expect(page.getByText('Sai tên đăng nhập, email hoặc mật khẩu')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });
});
