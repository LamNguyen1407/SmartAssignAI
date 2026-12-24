import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { makeZip } from '../../backend/test/helpers/make-zip';

// Dữ liệu E2E nằm trong database riêng; backend chạy với MONGODB_URI trỏ cùng database (e2e/README.md).
export const API_URL = 'http://localhost:3001';
export const MONGODB_URI =
  process.env.E2E_MONGODB_URI ??
  'mongodb://127.0.0.1:27017/smartassign_e2e?directConnection=true';
export const SAMPLE_FIXTURES_DIR = path.join(
  __dirname,
  '..',
  '..',
  'ai',
  'evaluation',
  'fixtures',
);
export const SAMPLE_SPEC_DIR = path.join(SAMPLE_FIXTURES_DIR, 'sample-spec');
// F-M5-1 của kế hoạch M5: yêu cầu đánh giá mẫu trên đề mẫu.
const ASSESSMENT_REQUEST = path.join(
  __dirname,
  '..',
  '..',
  'ai',
  'contracts',
  'v1',
  'examples',
  'assessment-request-assessment-mode.json',
);
// Mục 5.2 của đề mẫu, cùng lệnh với SAMPLE_COMPILE của ai/evaluation/sample_assignment.py.
export const SAMPLE_COMPILE_COMMAND =
  'g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp';
const AUTH_DIR = path.join(__dirname, '..', '.auth');

export type Role = 'student' | 'lecture' | 'admin';
export type Cookie = Awaited<ReturnType<APIRequestContext['storageState']>>['cookies'][number];

export const LEGACY_QUESTION = 'Câu hỏi của phiên cũ: đề có yêu cầu đọc tệp nhật ký không?';
export const LEGACY_ANSWER = 'Câu trả lời của phiên cũ: có, nhiệm vụ 3 đọc tệp nhật ký phiên sạc.';

export function randomHex(length: number): string {
  return randomBytes(Math.ceil(length / 2))
    .toString('hex')
    .slice(0, length);
}

export function authFile(role: 'lecture' | 'admin'): string {
  return path.join(AUTH_DIR, `${role}.json`);
}

export function savedCookies(role: 'lecture' | 'admin'): Cookie[] {
  return JSON.parse(readFileSync(authFile(role), 'utf8')).cookies;
}

// Chỉ nêu route và mã HTTP: thân lỗi có thể chép lại dữ liệu đã gửi.
export async function expectOk(res: APIResponse, label: string): Promise<void> {
  if (!res.ok()) throw new Error(`${label} → HTTP ${res.status()}`);
}

export async function withDb<T>(mongoUri: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = new MongoClient(mongoUri);
  try {
    await client.connect();
    return await fn(client.db());
  } finally {
    await client.close();
  }
}

export function apiAs(apiUrl: string, cookies: Cookie[]): Promise<APIRequestContext> {
  return request.newContext({ baseURL: apiUrl, storageState: { cookies, origins: [] } });
}

// Đăng ký không cho tự chọn vai trò, nên vai trò khác sinh viên được nâng bằng driver trước khi đăng nhập
// (vai trò nằm trong JWT). Mật khẩu sinh ngẫu nhiên, không ghi ra đâu.
export async function seedUser(
  apiUrl: string,
  mongoUri: string,
  role: Role,
): Promise<{ userId: string; cookies: Cookie[] }> {
  const username = `e2e_${role}_${randomHex(8)}`;
  const password = `Aa1!${randomHex(12)}`;
  const api = await request.newContext({ baseURL: apiUrl });
  try {
    await expectOk(
      await api.post('/auth/signup', {
        data: {
          name: `E2E ${role}`,
          username,
          password,
          email: `${username}@example.test`,
          gender: 'other',
        },
      }),
      'POST /auth/signup',
    );
    if (role !== 'student') {
      const { matchedCount } = await withDb(mongoUri, (db) =>
        db.collection('users').updateOne({ username }, { $set: { role } }),
      );
      if (matchedCount !== 1) throw new Error(`không nâng được vai trò ${role}`);
    }
    const login = await api.post('/auth/login', { data: { identifier: username, password } });
    await expectOk(login, 'POST /auth/login');
    const body = await login.json();
    const { cookies } = await api.storageState();
    return { userId: String(body.data._id), cookies };
  } finally {
    await api.dispose();
  }
}

export async function seedCourse(mongoUri: string): Promise<{ courseId: string; name: string }> {
  const suffix = randomHex(6);
  const name = `Môn E2E ${suffix}`;
  const now = new Date();
  const { insertedId } = await withDb(mongoUri, (db) =>
    db.collection('courses').insertOne({ name, id: `E2E-${suffix}`, createdAt: now, updatedAt: now }),
  );
  return { courseId: insertedId.toHexString(), name };
}

export async function createAssignment(
  api: APIRequestContext,
  courseId: string,
  title: string,
): Promise<{ assignmentId: string; title: string }> {
  const res = await api.post('/assignments', {
    data: { courseId, semester: 'HK251', index: 1, title },
  });
  await expectOk(res, 'POST /assignments');
  return { assignmentId: (await res.json()).id, title };
}

export async function waitUntilReady(
  api: APIRequestContext,
  assignmentId: string,
  documentId: string,
): Promise<void> {
  // Đếm số lần hỏi thay vì đọc đồng hồ: Date.now() nhảy khi máy ngủ, còn setTimeout thì không.
  for (let attempt = 0; attempt < 60; attempt++) {
    const res = await api.get(`/assignments/${assignmentId}/spec-versions`);
    await expectOk(res, 'GET /assignments/:id/spec-versions');
    const version = (await res.json()).find(
      (v: { documentId: string }) => v.documentId === documentId,
    );
    if (version?.ingestStatus === 'ready') return;
    if (version?.ingestStatus === 'failed') {
      throw new Error(`nạp đề thất bại: ${version.ingestError?.code}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('nạp đề chưa xong sau 60 s');
}

// Bài đang mở với `spec.md` của đề mẫu đã nạp và xác nhận, tạo hoàn toàn qua route K7.
export async function seedOpenAssignment(
  apiUrl: string,
  lecturerCookies: Cookie[],
  courseId: string,
): Promise<{ assignmentId: string; title: string }> {
  const api = await apiAs(apiUrl, lecturerCookies);
  try {
    // Tiêu đề duy nhất: database không bị xoá giữa các lần lặp của --repeat-each.
    const { assignmentId, title } = await createAssignment(
      api,
      courseId,
      `Bài mẫu E2E ${randomHex(6)}`,
    );
    const upload = await api.post(`/assignments/${assignmentId}/spec-versions`, {
      multipart: {
        file: {
          name: 'spec.md',
          mimeType: 'text/markdown',
          buffer: readFileSync(path.join(SAMPLE_SPEC_DIR, 'spec.md')),
        },
        language: 'vi',
      },
    });
    await expectOk(upload, 'POST /assignments/:id/spec-versions');
    const { documentId } = await upload.json();
    await waitUntilReady(api, assignmentId, documentId);

    const detail = await api.get(`/assignments/${assignmentId}/spec-versions/${documentId}`);
    await expectOk(detail, 'GET /assignments/:id/spec-versions/:documentId');
    const { ingestSummary } = await detail.json();
    await expectOk(
      await api.post(`/assignments/${assignmentId}/spec-versions/${documentId}/confirm`, {
        data: { protectedIdentifiers: ingestSummary.suggestedProtectedIdentifiers },
      }),
      'POST /assignments/:id/spec-versions/:documentId/confirm',
    );
    await expectOk(
      await api.patch(`/assignments/${assignmentId}`, { data: { status: 'open' } }),
      'PATCH /assignments/:id',
    );
    return { assignmentId, title };
  } finally {
    await api.dispose();
  }
}

// Zip như giảng viên tải lên: mọi tệp của thư mục, tên tương đối, đã sắp xếp.
export function zipDirectory(dir: string): Buffer {
  const names = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
  return makeZip(
    Object.fromEntries(names.map((name) => [name, readFileSync(path.join(dir, name))])),
  );
}

// Bật tự kiểm tra bằng đề mẫu: lệnh và quy định ở mục 5 của đề, file khung, nhóm test vào/ra công khai.
export async function seedSelfCheck(
  apiUrl: string,
  lecturerCookies: Cookie[],
  assignmentId: string,
): Promise<void> {
  const zip = (dir: string, name: string) => ({
    name,
    mimeType: 'application/zip',
    buffer: zipDirectory(path.join(SAMPLE_FIXTURES_DIR, dir)),
  });
  const api = await apiAs(apiUrl, lecturerCookies);
  try {
    await expectOk(
      await api.put(`/assignments/${assignmentId}/check-config`, {
        data: {
          compileCommand: SAMPLE_COMPILE_COMMAND,
          submitFiles: ['charging.cpp'],
          rules: {
            allowedIncludes: [
              '<iostream>',
              '<fstream>',
              '<string>',
              '<cmath>',
              '<iomanip>',
              '"charging.h"',
            ],
            bannedPatterns: ['rule:no_main', 'rule:no_output'],
          },
        },
      }),
      'PUT /assignments/:id/check-config',
    );
    await expectOk(
      await api.put(`/assignments/${assignmentId}/starter`, {
        multipart: { file: zip('sample-starter', 'initial.zip') },
      }),
      'PUT /assignments/:id/starter',
    );
    await expectOk(
      await api.post(`/assignments/${assignmentId}/test-groups`, {
        multipart: {
          file: zip('sample-tests/public-io', 'public-io.zip'),
          name: 'Ví dụ trong đề',
          kind: 'io',
          compare: 'trim',
        },
      }),
      'POST /assignments/:id/test-groups',
    );
  } finally {
    await api.dispose();
  }
}

// Bật chấm theo chuẩn đầu ra: chuẩn đầu ra, tiêu chí đúng nội dung F-M5-1, thêm một nhóm test ẩn.
// Trả tên nhóm ẩn và tên một case của nó, để test khẳng định sinh viên không thấy.
export async function seedAssessmentAssignment(
  apiUrl: string,
  lecturerCookies: Cookie[],
  courseId: string,
  assignmentId: string,
): Promise<{ hiddenGroupName: string; hiddenCaseName: string }> {
  await seedSelfCheck(apiUrl, lecturerCookies, assignmentId);
  const { outcomes, criteria } = JSON.parse(readFileSync(ASSESSMENT_REQUEST, 'utf8'));
  const hiddenGroupName = 'hidden-io';
  const api = await apiAs(apiUrl, lecturerCookies);
  try {
    await expectOk(
      await api.put(`/course/${courseId}/outcomes`, {
        data: {
          outcomes: [
            { code: 'L.O.1', description: 'Viết chương trình có cấu trúc bằng hàm.' },
            { code: 'L.O.2', description: 'Dùng kiểu dữ liệu có cấu trúc để giải bài toán.' },
            { code: 'L.O.3', description: 'Đọc, kiểm tra và xử lý dữ liệu từ tệp.' },
          ],
          revision: 0,
        },
      }),
      'PUT /course/:id/outcomes',
    );
    await expectOk(
      await api.put(`/assignments/${assignmentId}/outcomes`, { data: { outcomes, revision: 0 } }),
      'PUT /assignments/:id/outcomes',
    );
    await expectOk(
      await api.post(`/assignments/${assignmentId}/test-groups`, {
        multipart: {
          file: {
            name: 'hidden-io.zip',
            mimeType: 'application/zip',
            buffer: zipDirectory(path.join(SAMPLE_FIXTURES_DIR, 'sample-tests/hidden-io')),
          },
          name: hiddenGroupName,
          visibility: 'hidden',
          kind: 'io',
          compare: 'trim',
        },
      }),
      'POST /assignments/:id/test-groups (hidden)',
    );
    const list = await api.get(`/assignments/${assignmentId}/test-groups`);
    await expectOk(list, 'GET /assignments/:id/test-groups');
    const groups = (await list.json()).map((group: { id: string }) => group.id);
    if (groups.length !== 2) throw new Error(`cần 2 nhóm test, có ${groups.length}`);
    for (const criterion of criteria) {
      const config = criterion.evidence === 'tests' ? { groups } : criterion.config;
      await expectOk(
        await api.post(`/assignments/${assignmentId}/criteria`, { data: { ...criterion, config } }),
        `POST /assignments/:id/criteria (${criterion.code})`,
      );
    }
    return { hiddenGroupName, hiddenCaseName: 'plate-spaces' };
  } finally {
    await api.dispose();
  }
}

// Phiên trước v2: chỉ có courseId, không có assignmentId (K9: chỉ xem).
export async function seedLegacySession(
  mongoUri: string,
  studentId: string,
  courseId: string,
): Promise<{ sessionId: string }> {
  const asked = new Date(Date.now() - 60_000);
  const answered = new Date(asked.getTime() + 1_000);
  return withDb(mongoUri, async (db) => {
    const { insertedId } = await db.collection('chatsessions').insertOne({
      courseId: new ObjectId(courseId),
      userId: new ObjectId(studentId),
      title: 'Phiên cũ E2E',
      summaryContext: '',
      createdAt: asked,
      updatedAt: answered,
    });
    await db.collection('messages').insertMany([
      {
        sessionId: insertedId,
        type: 'user',
        content: LEGACY_QUESTION,
        contextContent: '',
        summary: '',
        createdAt: asked,
        updatedAt: asked,
      },
      {
        sessionId: insertedId,
        type: 'assistant',
        content: LEGACY_ANSWER,
        contextContent: '',
        summary: '',
        createdAt: answered,
        updatedAt: answered,
      },
    ]);
    return { sessionId: insertedId.toHexString() };
  });
}

// Ngày theo giờ Việt Nam, cùng dạng `day` với quotaDay của backend (K14); e2e/ không import code backend.
function vietnamDay(at: number): string {
  return new Date(at + 7 * 60 * 60_000).toISOString().slice(0, 10);
}

// Đặt số câu đã hỏi cho hôm nay và ngày mai: test chạy sát 00:00 giờ Việt Nam vẫn gặp đúng bộ đếm.
export async function seedChatQuota(
  mongoUri: string,
  userId: string,
  count: number,
): Promise<void> {
  const now = Date.now();
  await withDb(mongoUri, (db) =>
    db.collection('chatquotas').insertMany(
      [now, now + 24 * 60 * 60_000].map((at) => ({
        userId: new ObjectId(userId),
        day: vietnamDay(at),
        count,
        createdAt: new Date(now),
      })),
    ),
  );
}

// Chỉ xoá database có tên dành cho E2E: URI trỏ nhầm database dev (hay không ghi database, khi đó
// driver dùng `test`) sẽ mất sạch dữ liệu trong volume dùng chung. Kiểm tên trước khi kết nối.
const E2E_DATABASE_NAME = /^smartassign_e2e/;

// Không drop database: backend và ai-api đã tạo index (unique) trong đó khi khởi động.
export async function clearDatabase(mongoUri: string): Promise<void> {
  const { databaseName } = new MongoClient(mongoUri).db();
  if (!E2E_DATABASE_NAME.test(databaseName)) {
    throw new Error(
      `"${databaseName}" không phải database E2E: tên phải bắt đầu bằng smartassign_e2e (e2e/README.md)`,
    );
  }
  await withDb(mongoUri, async (db) => {
    const collections = await db.listCollections({}, { nameOnly: true }).toArray();
    for (const { name, type } of collections) {
      if (type === 'collection' && !name.startsWith('system.')) {
        await db.collection(name).deleteMany({});
      }
    }
  });
}
