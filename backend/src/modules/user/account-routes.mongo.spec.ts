import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken } from '@nestjs/mongoose';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import * as fs from 'fs';
import { Connection, Types } from 'mongoose';
import * as os from 'os';
import * as path from 'path';
import * as request from 'supertest';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';

const PASSWORD = 'Abcdef1!';

// Cả AppModule trên MongoDB thật: model giả không cast và không áp phép chiếu.
describeMongo('account routes in the real app (MongoDB)', (uri) => {
  const savedEnv = process.env;
  const savedCwd = process.cwd();
  const admin = { userId: newId(), role: Role.ADMIN };
  const victim = {
    _id: newId(),
    name: 'Người dùng A',
    username: 'nguoidunga',
    email: 'a@example.invalid',
    gender: 'other',
  };
  let tmp: string;
  let app: NestExpressApplication;
  let connection: Connection;
  let users: any;

  beforeAll(async () => {
    // Thư mục rỗng để ConfigModule không đọc .env của máy dev.
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-'));
    process.chdir(tmp);
    const url = new URL(uri);
    url.pathname = `/${randomDbName()}`;
    process.env = {
      ...savedEnv,
      NODE_ENV: 'test',
      MONGODB_URI: url.toString(),
      JWT_SECRET: TEST_JWT_SECRET,
      AI_SERVICE_URL: 'http://127.0.0.1:9',
      AI_SERVICE_TOKEN: 'T'.repeat(40),
      USER_REF_SECRET: 'S'.repeat(40),
      STUDENT_REF_SECRET: 'R'.repeat(40),
      AUTH_IP_LIMIT_PER_MINUTE: '1000',
      AUTH_ACCOUNT_LIMIT_PER_MINUTE: '1000',
      SIGNUP_IP_LIMIT_PER_HOUR: '1000',
    };
    const { AppModule } = await import('../../app.module');
    const { configureApp } = await import('../../app.setup');
    const { EmailService } = await import('../email/email.service');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailService)
      .useValue({ sendMail: jest.fn() })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await listenLocal(app);
    connection = moduleRef.get<Connection>(getConnectionToken());
    users = connection.model('User');
    await users.init();
  }, 30_000);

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

  beforeEach(async () => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
    jest.spyOn(console, 'log').mockImplementation();
    await users.deleteMany({});
    await users.create({
      ...victim,
      password: await bcrypt.hash(PASSWORD, 4),
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const asAdmin = (test: request.Test) => test.set('Cookie', authCookie(admin));
  const asVictim = (test: request.Test) =>
    test.set('Cookie', authCookie({ userId: victim._id, role: Role.USER }));
  const newcomer = {
    name: 'Người dùng B',
    username: 'nguoidungb',
    email: 'b@example.invalid',
    password: PASSWORD,
    gender: 'female',
  };
  const login = (identifier: string) =>
    http().post('/auth/login').send({ identifier, password: PASSWORD });

  const ROUTES: [string, () => request.Test][] = [
    ['POST /auth/signup', () => http().post('/auth/signup')],
    ['POST /user', () => asAdmin(http().post('/user'))],
  ];
  // `$regex` khớp và không khớp phải trả lời như nhau, không thì đọc dần được email.
  const BAD = [
    { $ne: null },
    { $regex: '^a' },
    { $regex: '^z' },
    ['a@example.invalid'],
    null,
    '',
    12,
  ];
  for (const [route, send] of ROUTES) {
    it.each(
      ['email', 'username'].flatMap((field) =>
        BAD.map((value) => [field, value] as const),
      ),
    )(`${route} refuses %s = %j before any lookup`, async (field, value) => {
      const lookup = jest.spyOn(users, 'findOne');
      const res = await send().send({ ...newcomer, [field]: value });
      expect(res.status).toBe(400);
      expect(lookup).not.toHaveBeenCalled();
      expect(await users.countDocuments({})).toBe(1);
    });

    it.each(['email', 'username'])(
      `${route} refuses an operator in a urlencoded %s`,
      async (field) => {
        const lookup = jest.spyOn(users, 'findOne');
        const body = new URLSearchParams({ ...newcomer });
        body.delete(field);
        body.set(`${field}[$regex]`, '^a');
        const res = await send().type('form').send(body.toString());
        expect(res.status).toBe(400);
        expect(lookup).not.toHaveBeenCalled();
      },
    );

    it(`${route} refuses @ in the user name`, async () => {
      await send()
        .send({ ...newcomer, username: victim.email })
        .expect(400);
      expect(await users.countDocuments({})).toBe(1);
    });
  }

  it.each<[string, unknown]>([
    ['password', { a: 1 }],
    ['password', ''],
    ['username', '   '],
    ['name', { $ne: null }],
    ['gender', 'x'],
    ['role', 'root'],
    ['role', null],
    ['phoneNumber', { $ne: null }],
    ['dateOfBirth', 'hôm qua'],
  ])('POST /user refuses %s = %j', async (field, value) => {
    await asAdmin(http().post('/user'))
      .send({ ...newcomer, [field]: value })
      .expect(400);
    expect(await users.countDocuments({})).toBe(1);
  });

  it.each<[string, unknown]>([
    ['id', { $ne: null }],
    ['id', 'not-an-id'],
    ['name', { $ne: null }],
    ['name', ''],
    ['name', null],
    ['gender', 'x'],
    ['gender', null],
    ['role', { $ne: null }],
    ['role', 'root'],
    ['role', null],
    ['phoneNumber', ['1']],
    ['dateOfBirth', { $gt: '' }],
  ])('PATCH /user refuses %s = %j', async (field, value) => {
    const before = await users.findById(victim._id).lean();
    await asAdmin(http().patch('/user'))
      .send({ id: victim._id, name: 'Tên mới', [field]: value })
      .expect(400);
    expect(await users.findById(victim._id).lean()).toEqual(before);
  });

  it('the admin forms still work, with their empty optional fields', async () => {
    const { body } = await asAdmin(http().post('/user'))
      .send({ ...newcomer, role: 'lecture', confirmPassword: PASSWORD })
      .expect(201);
    expect(body).toMatchObject({ username: 'nguoidungb', role: 'lecture' });
    const edited = await asAdmin(http().patch('/user'))
      .send({
        id: body._id,
        name: 'Tên mới',
        email: newcomer.email,
        gender: 'male',
        phoneNumber: null,
        dateOfBirth: null,
        role: 'lecture',
      })
      .expect(200);
    expect(edited.body).toMatchObject({ name: 'Tên mới', gender: 'male' });
  });

  describe("an account whose user name is somebody's e-mail", () => {
    // Tài khoản cũ, tạo trước khi tên đăng nhập bị cấm chứa `@`; đứng trước trong collection.
    beforeEach(async () => {
      const owner = await users.findById(victim._id).lean();
      await users.deleteMany({});
      await users.create({
        ...newcomer,
        username: victim.email,
        password: await bcrypt.hash('Khac-mat-khau1!', 4),
      });
      await users.collection.insertOne(owner);
    });

    it('does not block the login of the owner of that e-mail', async () => {
      const { body } = await login(victim.email).expect(201);
      expect(body.data._id).toBe(victim._id);
      await login(victim.username).expect(201);
    });

    it('can still log in with its own e-mail', async () => {
      const { body } = await http()
        .post('/auth/login')
        .send({ identifier: newcomer.email, password: 'Khac-mat-khau1!' })
        .expect(201);
      expect(body.data.username).toBe(victim.email);
    });
  });

  it('no route that returns a user returns the password hash', async () => {
    const NEW_PASSWORD = 'Moi-mat-khau1!';
    const id = victim._id;
    const calls: Record<string, () => request.Test> = {
      signup: () => http().post('/auth/signup').send(newcomer),
      login: () => login(victim.username),
      profile: () => asVictim(http().get('/auth/profile')),
      changePassword: () =>
        asVictim(http().post('/auth/change-password')).send({
          oldPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        }),
      allUser: () => asAdmin(http().get('/user/allUser')),
      create: () =>
        asAdmin(http().post('/user')).send({
          ...newcomer,
          username: 'nguoidungc',
          email: 'c@example.invalid',
        }),
      edit: () => asAdmin(http().patch('/user')).send({ id, name: 'Tên mới' }),
      remove: () => asAdmin(http().delete('/user')).send({ id }),
    };
    const leaks: string[] = [];
    for (const [name, call] of Object.entries(calls)) {
      const res = await call();
      expect([name, res.status]).toEqual([
        name,
        name.match(/profile|allUser|edit|remove/) ? 200 : 201,
      ]);
      // `$2b$` là đầu của mọi hash bcrypt.
      if (/"password"|\$2[aby]\$/.test(res.text)) leaks.push(name);
    }
    expect(leaks).toEqual([]);
  });

  describe('logs without personal data', () => {
    const lines = () =>
      JSON.stringify([
        ...jest.mocked(console.log).mock.calls,
        ...(['log', 'warn', 'error'] as const).flatMap((level) =>
          jest.mocked(Logger.prototype[level]).mock.calls.map(String),
        ),
      ]);

    it('GET /auth/profile logs nothing', async () => {
      await asVictim(http().get('/auth/profile')).expect(200);
      expect(lines()).toBe('[]');
    });

    // Lỗi trùng khoá của MongoDB chứa nguyên email.
    it.each(ROUTES)(
      '%s answers 400 when the same account was created a moment ago',
      async (_, send) => {
        jest.spyOn(users, 'findOne').mockResolvedValueOnce(null);
        const res = await send().send({ ...newcomer, email: victim.email });
        expect(lines()).not.toContain(victim.email);
        expect(res.status).toBe(400);
        expect(await users.countDocuments({})).toBe(1);
      },
    );

    it('a broken JSON body is not logged', async () => {
      await http()
        .post('/auth/login')
        .type('json')
        .send(`{"password":"${PASSWORD}" x`)
        .expect(400);
      expect(lines()).toBe('[]');
    });
  });

  it('change-password stores the new password', async () => {
    await asVictim(http().post('/auth/change-password'))
      .send({ oldPassword: PASSWORD, newPassword: 'Moi-mat-khau1!' })
      .expect(201);
    await login(victim.username).expect(400);
    await http()
      .post('/auth/login')
      .send({ identifier: victim.username, password: 'Moi-mat-khau1!' })
      .expect(201);
  });

  describe('sessions and reset links', () => {
    const NEW_PASSWORD = 'Moi-mat-khau1!';
    const refreshTokens = () => connection.model('RefreshToken');
    const resetTokens = () => connection.model('ResetToken');
    const HOUR = 3_600_000;

    beforeEach(async () => {
      await refreshTokens().deleteMany({});
      await resetTokens().deleteMany({});
    });

    const signIn = async () => {
      const res = await login(victim.username).expect(201);
      const cookies = res.headers['set-cookie'] as unknown as string[];
      return cookies
        .find((cookie) => cookie.startsWith('refreshToken='))!
        .split(';')[0];
    };
    const refresh = (cookie: string) =>
      http().post('/auth/refresh').set('Cookie', cookie);
    const resetLink = (token: string, expiresAt: Date) =>
      resetTokens().create({ userId: victim._id, token, expiresAt });
    const reset = (token: string) =>
      http()
        .post('/auth/reset-password')
        .send({ token, password: NEW_PASSWORD });

    it('changing the password ends every session', async () => {
      const cookie = await signIn();
      await asVictim(http().post('/auth/change-password'))
        .send({ oldPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(201);
      await refresh(cookie).expect(400);
    });

    it('resetting the password ends every session', async () => {
      const cookie = await signIn();
      await resetLink('link-1', new Date(Date.now() + HOUR));
      await reset('link-1').expect(201);
      await refresh(cookie).expect(400);
    });

    // Đổi mật khẩu xong hẳn ngay trước khi token mới của `send` được ký và lưu.
    const changeDuring = async (send: () => request.Test) => {
      const jwt = app.get(JwtService, { strict: false });
      const sign = jwt.signAsync.bind(jwt);
      jest.spyOn(jwt, 'signAsync').mockImplementationOnce(async (payload) => {
        await asVictim(http().post('/auth/change-password'))
          .send({ oldPassword: PASSWORD, newPassword: NEW_PASSWORD })
          .expect(201);
        return sign(payload);
      });
      await send().expect(400);
      expect(await refreshTokens().countDocuments({})).toBe(0);
    };

    it('a refresh that is running does not outlive a password change', async () => {
      const cookie = await signIn();
      await changeDuring(() => refresh(cookie));
    });

    it('a sign-in with the old password does not outlive a password change', () =>
      changeDuring(() => login(victim.username)));

    it('logging out ends every session, even when two sign-ins raced', async () => {
      const cookie = await signIn();
      await refreshTokens().create({
        userId: victim._id,
        token: 'raced',
        expiresAt: new Date(Date.now() + HOUR),
      });
      await asVictim(http().post('/auth/logout')).expect(201);
      await refresh(cookie).expect(400);
      await refresh('refreshToken=raced').expect(400);
    });

    it('a wrong old password changes nothing and keeps the session', async () => {
      const cookie = await signIn();
      await asVictim(http().post('/auth/change-password'))
        .send({ oldPassword: 'Sai-mat-khau1!', newPassword: NEW_PASSWORD })
        .expect(400);
      await refresh(cookie).expect(201);
      await login(victim.username).expect(201);
    });

    it('a refresh token works once', async () => {
      const cookie = await signIn();
      await refresh(cookie).expect(201);
      await refresh(cookie).expect(400);
    });

    it('unknown and expired reset links change nothing', async () => {
      await resetLink('old-link', new Date(Date.now() - 1000));
      await reset('old-link').expect(400);
      await reset('no-such-link').expect(400);
      await login(victim.username).expect(201);
    });

    it('two uses of one reset link at the same time succeed once', async () => {
      await resetLink('link-2', new Date(Date.now() + HOUR));
      const codes = await Promise.all(
        [reset('link-2'), reset('link-2')].map(async (r) => (await r).status),
      );
      expect(codes.sort()).toEqual([201, 400]);
    });
  });

  it('a chat session is returned without the summary written by the model', async () => {
    const { insertedId } = await connection
      .collection('chatsessions')
      .insertOne({
        userId: new Types.ObjectId(victim._id),
        title: 'Phiên cũ',
        summaryContext: 'int main() { return 0; }',
        summarizedUntil: new Types.ObjectId(),
        createdAt: new Date(),
      });
    const list = await asVictim(http().get('/chat/get-chat-sessions')).expect(
      200,
    );
    const one = await asVictim(
      http().get(`/chat/get-session-by-id/${insertedId}`),
    ).expect(200);
    for (const res of [list, one]) {
      expect(res.text).toContain('Phiên cũ');
      expect(res.text).not.toContain('summaryContext');
      expect(res.text).not.toContain('summarizedUntil');
      expect(res.text).not.toContain('int main');
    }
  });
});
