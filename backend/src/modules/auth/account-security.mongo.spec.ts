import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getConnectionToken } from '@nestjs/mongoose';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import * as request from 'supertest';
import { configureApp } from 'src/app.setup';
import { listenLocal } from '../../../test/helpers/auth';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { EmailService } from '../email/email.service';

// Chạy cả app trên MongoDB thật: toán tử trong body chỉ lộ ra ở truy vấn thật.
describeMongo('Account routes against MongoDB (HTTP)', (uri) => {
  const savedEnv = process.env;
  const savedCwd = process.cwd();
  const PASSWORD = 'Abcdef1!';
  let tmp: string;
  let app: NestExpressApplication;
  let connection: Connection;

  beforeAll(async () => {
    // ConfigModule đọc .env ở process.cwd(); thư mục rỗng để .env của máy dev không lọt vào.
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'account-'));
    process.chdir(tmp);
    const url = new URL(uri);
    url.pathname = `/${randomDbName()}`;
    const secret = () => randomBytes(32).toString('hex');
    process.env = {
      NODE_ENV: 'test',
      MONGODB_URI: url.toString(),
      JWT_SECRET: secret(),
      AI_SERVICE_URL: 'http://127.0.0.1:9',
      AI_SERVICE_TOKEN: secret(),
      USER_REF_SECRET: secret(),
    };
    // Nạp sau khi chdir: ConfigModule.forRoot chạy lúc import.
    const { AppModule } = await import('../../app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // Boundary SMTP: không gửi mail thật.
      .overrideProvider(EmailService)
      .useValue({ sendMail: jest.fn() })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await listenLocal(app);
    connection = moduleRef.get<Connection>(getConnectionToken());
  }, 120_000);

  afterEach(async () => {
    for (const name of ['users', 'refreshtokens', 'chatsessions']) {
      await connection.collection(name).deleteMany({});
    }
  });

  afterAll(async () => {
    try {
      await connection?.dropDatabase();
      await app?.close();
    } finally {
      process.chdir(savedCwd);
      process.env = savedEnv;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  const http = () => request(app.getHttpServer());
  const users = () => connection.collection('users');

  // Đúng những gì RegisterForm gửi khi chỉ điền ô bắt buộc.
  const form = (username: string, extra: object = {}) => ({
    name: 'Người Dùng',
    username,
    email: `${username}@example.test`,
    password: PASSWORD,
    gender: 'male',
    phoneNumber: '',
    ...extra,
  });
  const signUp = (body: object) => http().post('/auth/signup').send(body);
  const login = (identifier: string) =>
    http().post('/auth/login').send({ identifier, password: PASSWORD });
  const cookieOf = async (username: string) => {
    const res = await login(username).expect(201);
    return res.headers['set-cookie'] as unknown as string[];
  };
  const adminCookie = async () => {
    await signUp(form('admin1')).expect(201);
    await users().updateOne(
      { username: 'admin1' },
      { $set: { role: 'admin' } },
    );
    return cookieOf('admin1');
  };

  describe('POST /auth/signup', () => {
    it.each([
      ['json', 'email', { email: { $regex: '^a' } }],
      ['json', 'username', { username: { $regex: '^a' } }],
      ['form', 'email', 'email[$regex]=^a'],
      ['form', 'username', 'username[$regex]=^a'],
    ])(
      'does not tell through a %s operator in %s that an account exists',
      async (type, _field, body) => {
        const send = () =>
          http().post('/auth/signup').type(type).send(body).expect(400);
        const without = await send();
        await signUp(form('alice')).expect(201);
        const withAccount = await send();
        expect(withAccount.body).toEqual(without.body);
      },
    );

    it('accepts what the form sends, with and without the optional fields', async () => {
      await signUp(form('an_1')).expect(201);
      await signUp(
        form('binh', {
          phoneNumber: '+84123456789',
          dateOfBirth: '2003-05-01T00:00:00.000Z',
          avatarUrl: 'blob:http://localhost:3000/0b2c',
        }),
      ).expect(201);
      expect(await users().countDocuments()).toBe(2);
    });

    it.each<[string, unknown]>([
      ['name', 'A'],
      ['username', 'abc'],
      ['username', 'victim@example.test'],
      ['email', 'khong-phai-email'],
      ['password', '1'],
      ['gender', 'x'],
      ['phoneNumber', '12345'],
      ['dateOfBirth', 'hôm qua'],
    ])('refuses %s = %j', async (field, value) => {
      await signUp(form('alice', { [field]: value })).expect(400);
      expect(await users().countDocuments()).toBe(0);
    });
  });

  describe('admin user routes', () => {
    it.each([
      { username: { $regex: '^a' }, email: 'x@example.test' },
      { username: 'xuan', email: { $regex: '^a' } },
      { email: 'x@example.test' },
      { username: 'xuan', email: 'x@example.test', name: { $ne: null } },
      { username: 'xuan', email: 'x@example.test', role: 'root' },
    ])('POST /user refuses %j before it reads accounts', async (extra) => {
      const cookie = await adminCookie();
      const { username: _u, email: _e, ...rest } = form('xuan');
      const { body } = await http()
        .post('/user')
        .set('Cookie', cookie)
        .send({ ...rest, ...extra })
        .expect(400);
      expect(body.message).toEqual(expect.any(Array));
      expect(await users().countDocuments()).toBe(1);
    });

    it.each([{ $ne: null }, ['6b2df9498c1f735ad6cf3b76'], 'x', undefined])(
      'PATCH and DELETE /user refuse id = %j and change nothing',
      async (id) => {
        const cookie = await adminCookie();
        await signUp(form('alice')).expect(201);
        await cookieOf('alice');
        const before = await users().find().toArray();
        for (const method of ['patch', 'delete'] as const) {
          await http()
            [method]('/user')
            .set('Cookie', cookie)
            .send({ id, name: 'Tên khác' })
            .expect(400);
        }
        expect(await users().find().toArray()).toEqual(before);
        expect(
          await connection.collection('refreshtokens').countDocuments(),
        ).toBe(2);
      },
    );
  });

  describe('login by e-mail or user name', () => {
    it('finds the owner of the e-mail when another user name equals it', async () => {
      // Tài khoản có từ trước khi tên đăng nhập bị cấm `@`.
      await signUp(form('squatter')).expect(201);
      await users().updateOne(
        { username: 'squatter' },
        { $set: { username: 'alice@example.test' } },
      );
      await signUp(form('alice')).expect(201);

      const byEmail = await login('alice@example.test').expect(201);
      expect(byEmail.body.data.username).toBe('alice');
      const byName = await login('alice').expect(201);
      expect(byName.body.data.username).toBe('alice');
      const oldAccount = await login('squatter@example.test').expect(201);
      expect(oldAccount.body.data.username).toBe('alice@example.test');
    });

    it('does not let the admin create a user name with @', async () => {
      const cookie = await adminCookie();
      await http()
        .post('/user')
        .set('Cookie', cookie)
        .send(form('xuan', { username: 'victim@example.test' }))
        .expect(400);
      expect(await users().countDocuments()).toBe(1);
    });
  });

  it('does not log who opens a page', async () => {
    await signUp(form('alice')).expect(201);
    const cookie = await cookieOf('alice');
    const log = jest.spyOn(console, 'log').mockImplementation();
    const res = await http().get('/auth/profile').set('Cookie', cookie);
    const calls = log.mock.calls.length;
    log.mockRestore();
    expect(res.body.user.email).toBe('alice@example.test');
    expect(calls).toBe(0);
  });

  it('never sends a password hash back', async () => {
    const cookie = await adminCookie();
    const asAdmin = (
      method: 'get' | 'post' | 'patch' | 'delete',
      url: string,
    ) => http()[method](url).set('Cookie', cookie);
    const bodies: Record<string, unknown> = {};
    bodies.changePassword = (
      await asAdmin('post', '/auth/change-password')
        .send({ oldPassword: PASSWORD, newPassword: 'Ghijkl2@' })
        .expect(201)
    ).body;
    const created = await asAdmin('post', '/user')
      .send(form('xuan', { role: 'lecture' }))
      .expect(201);
    const id = created.body._id;
    bodies.create = created.body;
    bodies.list = (await asAdmin('get', '/user/allUser').expect(200)).body;
    bodies.edit = (
      await asAdmin('patch', '/user').send({ id, name: 'Tên khác' }).expect(200)
    ).body;
    bodies.delete = (
      await asAdmin('delete', '/user').send({ id }).expect(200)
    ).body;

    for (const [route, body] of Object.entries(bodies)) {
      const text = JSON.stringify(body);
      expect([route, text.includes('username')]).toEqual([route, true]);
      expect([route, /"password"|\$2[aby]\$/.test(text)]).toEqual([
        route,
        false,
      ]);
    }
    expect(await users().countDocuments()).toBe(1);
  });
});
