import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  API_URL,
  MONGODB_URI,
  apiAs,
  authFile,
  clearDatabase,
  expectOk,
  seedUser,
} from './support/seed';

// Một admin và một giảng viên dùng chung (storageState); sinh viên do từng test tự tạo.
export default async function globalSetup(): Promise<void> {
  await clearDatabase(MONGODB_URI);
  for (const role of ['admin', 'lecture'] as const) {
    const { cookies } = await seedUser(API_URL, MONGODB_URI, role);
    // Tải đề lên cần đồng ý gửi dữ liệu cho LLM (K7, K9).
    const api = await apiAs(API_URL, cookies);
    try {
      await expectOk(await api.post('/me/llm-consent'), 'POST /me/llm-consent');
    } finally {
      await api.dispose();
    }
    mkdirSync(path.dirname(authFile(role)), { recursive: true });
    writeFileSync(authFile(role), JSON.stringify({ cookies, origins: [] }, null, 2));
  }
}
