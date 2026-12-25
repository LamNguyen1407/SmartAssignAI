import { defineConfig, devices } from '@playwright/test';

// Stack: compose (mongo, ai-api, ai-worker với LLM_PROVIDER=fake) chạy sẵn; backend và frontend
// đã build và được Playwright khởi động dưới đây. Biến cần đặt: e2e/README.md.
export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  // Một stack, model giả chạy tuần tự: log dễ đọc.
  workers: 1,
  // Mặc định 30 s không đủ: seed một bài đang mở chờ nạp đề tới 60 s, rồi test còn chờ câu trả lời.
  timeout: 180_000,
  // Mỗi lần chạy, kể cả ngoài CI, ghi báo cáo HTML vào playwright-report/ cho `npx playwright show-report`.
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    // Trên GitHub Actions, test lỗi thành chú thích công khai: log của job cần đăng nhập mới xem được.
    ...(process.env.GITHUB_ACTIONS ? [['github'] as ['github']] : []),
  ],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // Chưa đăng nhập thì GET /course trả 401: đủ để biết backend đã nghe.
      command: 'npm run start:prod',
      cwd: '../backend',
      url: 'http://localhost:3001/course',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // Cổng ghi rõ: `next start` đọc biến PORT, mà PORT của backend là 3001.
      command: 'npm run start -- --port 3000',
      cwd: '../frontend',
      url: 'http://localhost:3000/login',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
