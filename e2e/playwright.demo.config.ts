import { defineConfig, devices } from '@playwright/test';

// Kịch bản buổi demo (docs/demo/script.md) trên stack đã dựng và đã seed theo docs/deploy/laptop.md.
// Không tự khởi động server, không dọn database: chạy trên chính dữ liệu sẽ trình bày.
export default defineConfig({
  testDir: './demo',
  workers: 1,
  retries: 0,
  // Cùng mức với playwright.config.ts: bước tự kiểm tra chờ sandbox thật.
  timeout: 180_000,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-demo' }]],
  use: {
    baseURL: process.env.DEMO_BASE_URL ?? 'http://127.0.0.1:8080',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
