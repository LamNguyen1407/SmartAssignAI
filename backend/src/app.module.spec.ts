import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { describeMongo, randomDbName } from '../test/helpers/mongo-test';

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

describeMongo('AppModule without the legacy LLM variables', (uri) => {
  const savedEnv = process.env;
  const savedCwd = process.cwd();
  let tmp: string;

  beforeEach(() => {
    // ConfigModule đọc .env ở process.cwd(); thư mục rỗng để .env của máy dev không lọt vào.
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appmod-'));
    process.chdir(tmp);
    const env: Record<string, string> = { NODE_ENV: 'test' };
    for (const [name, value] of Object.entries(exampleVars())) {
      if (value !== '') env[name] = value;
    }
    const url = new URL(uri);
    url.pathname = `/${randomDbName()}`;
    env.MONGODB_URI = url.toString();
    env.JWT_SECRET = randomBytes(32).toString('hex');
    env.AI_SERVICE_TOKEN = randomBytes(32).toString('hex');
    env.USER_REF_SECRET = randomBytes(32).toString('hex');
    process.env = env;
  });

  afterEach(() => {
    process.chdir(savedCwd);
    process.env = savedEnv;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('compiles when no GEMINI_*, GROQ_* or API_* variable is set', async () => {
    // Nạp sau khi chdir: ConfigModule.forRoot chạy lúc import và đọc .env tại cwd.
    const { AppModule } = await import('./app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    try {
      const connection = moduleRef.get<Connection>(getConnectionToken());
      await connection.dropDatabase();
    } finally {
      await moduleRef.close();
    }
  });
});
