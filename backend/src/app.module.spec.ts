import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { createConnection, type Connection } from 'mongoose';
import * as request from 'supertest';
import { listenLocal } from '../test/helpers/auth';
import { describeMongo, randomDbName } from '../test/helpers/mongo-test';
import { configureApp } from './app.setup';

const ENV_EXAMPLE = path.join(__dirname, '..', '.env.example');

const LEGACY_VARS = [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'GEMINI_MODEL_ANSWER',
  'GEMINI_MODEL_LIGHT',
  'GROQ_MODEL_LARGE',
  'GROQ_MODEL_SMALL',
  'API_EMBEDDINGS',
  'API_HANDLE_FILE',
];

const exampleVars = (): Record<string, string> =>
  Object.fromEntries(
    fs
      .readFileSync(ENV_EXAMPLE, 'utf8')
      .split('\n')
      .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
      .map((line) => {
        const i = line.indexOf('=');
        return [line.slice(0, i), line.slice(i + 1)];
      }),
  );

describe('.env.example', () => {
  it('does not list the legacy LLM variables', () => {
    const names = Object.keys(exampleVars());
    for (const legacy of LEGACY_VARS) expect(names).not.toContain(legacy);
  });
});

// Đợi dựng index xong, nếu không index tạo sau khi drop làm database sống lại.
async function dropTestDatabase(connection: Connection): Promise<void> {
  await Promise.all(Object.values(connection.models).map((m) => m.init()));
  await connection.dropDatabase();
}

describeMongo('AppModule without the legacy LLM variables', (uri) => {
  const savedEnv = process.env;
  const savedCwd = process.cwd();
  let tmp: string;
  let dbName: string;

  beforeEach(() => {
    // ConfigModule đọc .env ở process.cwd(); thư mục rỗng để .env của máy dev không lọt vào.
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appmod-'));
    process.chdir(tmp);
    const env: Record<string, string> = { NODE_ENV: 'test' };
    for (const [name, value] of Object.entries(exampleVars())) {
      if (value !== '') env[name] = value;
    }
    const url = new URL(uri);
    dbName = randomDbName();
    url.pathname = `/${dbName}`;
    env.MONGODB_URI = url.toString();
    env.JWT_SECRET = randomBytes(32).toString('hex');
    env.AI_SERVICE_TOKEN = randomBytes(32).toString('hex');
    env.USER_REF_SECRET = randomBytes(32).toString('hex');
    env.STUDENT_REF_SECRET = randomBytes(32).toString('hex');
    process.env = env;
  });

  afterEach(async () => {
    process.chdir(savedCwd);
    process.env = savedEnv;
    fs.rmSync(tmp, { recursive: true, force: true });

    // Test phải tự dọn: database sót lại tích dần trên mongo dùng chung.
    const probe = await createConnection(uri).asPromise();
    try {
      const { databases } = await probe.db.admin().listDatabases();
      expect(databases.map((d) => d.name)).not.toContain(dbName);
    } finally {
      await probe.close();
    }
  });

  it('compiles when no GEMINI_*, GROQ_* or API_* variable is set', async () => {
    // Nạp sau khi chdir: ConfigModule.forRoot chạy lúc import và đọc .env tại cwd.
    const { AppModule } = await import('./app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    try {
      await dropTestDatabase(moduleRef.get<Connection>(getConnectionToken()));
    } finally {
      await moduleRef.close();
    }
    // Lần import AppModule đầu tiên tính vào thời gian của test này; máy bận thì quá 5 giây mặc định.
  }, 30_000);

  it('applies CHAT_IP_LIMIT_PER_MINUTE to the chat stream route, per minute', async () => {
    process.env.CHAT_IP_LIMIT_PER_MINUTE = '2';
    const { AppModule } = await import('./app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>();
    const connection = moduleRef.get<Connection>(getConnectionToken());
    try {
      configureApp(app);
      await listenLocal(app);
      // Health check của image dựa vào route này.
      await request(app.getHttpServer()).get('/health').expect(200);
      const ask = () =>
        request(app.getHttpServer())
          .post('/chat/sessions/665f00000000000000000001/messages/stream')
          .send({ question: 'a' });
      await ask().expect(401);
      await ask().expect(401);
      const limited = await ask().expect(429);
      expect(limited.body.code).toBe('ip_rate_limited');
      // Giây còn lại của cửa sổ 60 giây: bắt cả nhầm đơn vị `ttl`.
      const retryAfter = Number(limited.headers['retry-after']);
      expect(retryAfter).toBeGreaterThan(50);
      expect(retryAfter).toBeLessThanOrEqual(60);
    } finally {
      await dropTestDatabase(connection);
      await app.close();
    }
  });

  it('chat and auth keep their own limits in the real app module', async () => {
    process.env.CHAT_IP_LIMIT_PER_MINUTE = '3';
    process.env.AUTH_IP_LIMIT_PER_MINUTE = '5';
    const { AppModule } = await import('./app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>();
    const connection = moduleRef.get<Connection>(getConnectionToken());
    try {
      configureApp(app);
      await listenLocal(app);
      const http = request(app.getHttpServer());
      // Lần thứ mấy thì bị chặn, và bằng mã nào.
      const firstLimited = async (send: (i: number) => request.Test) => {
        for (let i = 1; i <= 10; i++) {
          const res = await send(i);
          if (res.status === 429) return [i, res.body.code];
        }
        return null;
      };
      expect(
        await firstLimited(() =>
          http
            .post('/chat/sessions/665f00000000000000000001/messages/stream')
            .send({ question: 'a' }),
        ),
      ).toEqual([4, 'ip_rate_limited']);
      expect(
        await firstLimited((i) =>
          http
            .post('/auth/login')
            .send({ identifier: `sv${i}@example.invalid`, password: 'x' }),
        ),
      ).toEqual([6, 'auth_rate_limited']);
    } finally {
      await dropTestDatabase(connection);
      await app.close();
    }
  });
});
