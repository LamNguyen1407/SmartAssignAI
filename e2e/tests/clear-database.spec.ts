import { expect, test } from '@playwright/test';
import { clearDatabase } from '../support/seed';

// Cổng 1 không có MongoDB: nếu chốt chặn hỏng, clearDatabase chỉ lỗi kết nối, không xoá được gì.
const OPTIONS = 'directConnection=true&serverSelectionTimeoutMS=500';

for (const [label, uri] of [
  ['the dev database', `mongodb://127.0.0.1:1/smartassign?${OPTIONS}`],
  ['a URI without a database (driver falls back to test)', `mongodb://127.0.0.1:1/?${OPTIONS}`],
]) {
  test(`clearDatabase refuses ${label}`, async () => {
    await expect(clearDatabase(uri)).rejects.toThrow(/không phải database E2E/);
  });
}
