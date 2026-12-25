import { Test } from '@nestjs/testing';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { ThrottlerModule } from '@nestjs/throttler';
import {
  authThrottlers,
  resolveAuthLimitsConfig,
} from 'src/config/auth-limits';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailService } from '../email/email.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { User } from 'src/model/schemas/user.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { everyAccountExists } from '../../../test/helpers/accounts';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { listenLocal, TEST_JWT_SECRET } from '../../../test/helpers/auth';

describe('AuthController (HTTP)', () => {
  let app: INestApplication;
  let userModel: any;
  let refreshTokenModel: any;
  let resetTokenModel: any;
  let sendMail: jest.Mock;

  // Payload giống RegisterForm của frontend: ô số điện thoại để trống gửi ''.
  const registerPayload = {
    name: 'Nguyễn Văn A',
    username: 'nguyenvana',
    email: 'a@example.com',
    password: 'Abcdef1!',
    gender: 'male',
    phoneNumber: '',
    dateOfBirth: '2003-05-01T00:00:00.000Z',
  };

  const boot = async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    userModel = fakeModel();
    refreshTokenModel = fakeModel();
    resetTokenModel = fakeModel();
    sendMail = jest.fn();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        JwtModule.register({ secret: TEST_JWT_SECRET }),
        ThrottlerModule.forRoot(authThrottlers(resolveAuthLimitsConfig({}))),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        everyAccountExists,
        JwtStrategy,
        // Boundary SMTP: không gửi mail thật.
        { provide: EmailService, useValue: { sendMail } },
        { provide: getModelToken(User.name), useValue: userModel },
        {
          provide: getModelToken(RefreshToken.name),
          useValue: refreshTokenModel,
        },
        { provide: getModelToken(ResetToken.name), useValue: resetTokenModel },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  };

  beforeEach(boot);

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  describe('POST /auth/signup', () => {
    it('bỏ qua role, isActive, isEmailVerified gửi trong body', async () => {
      await http()
        .post('/auth/signup')
        .send({
          ...registerPayload,
          role: 'admin',
          isActive: false,
          isEmailVerified: true,
        })
        .expect(201);

      expect(userModel.docs).toHaveLength(1);
      const saved = userModel.docs[0];
      // Không lấy từ body nên schema tự đặt mặc định: role 'user'.
      expect(saved).not.toHaveProperty('role');
      expect(saved).not.toHaveProperty('isActive');
      expect(saved).not.toHaveProperty('isEmailVerified');
    });

    it('nhận đăng ký hợp lệ từ form frontend hiện tại', async () => {
      await http().post('/auth/signup').send(registerPayload).expect(201);

      const saved = userModel.docs[0];
      expect(saved).toMatchObject({
        name: registerPayload.name,
        username: registerPayload.username,
        email: registerPayload.email,
        gender: registerPayload.gender,
      });
      expect(saved.password).not.toBe(registerPayload.password);
    });

    it('không trả hash mật khẩu trong response', async () => {
      const res = await http()
        .post('/auth/signup')
        .send(registerPayload)
        .expect(201);

      expect(res.body.username).toBe(registerPayload.username);
      expect(res.body).not.toHaveProperty('password');
    });
  });

  describe('the rules of the sign-up form', () => {
    const signUp = (extra: object) =>
      http()
        .post('/auth/signup')
        .send({ ...registerPayload, ...extra });

    // `undefined` thì JSON bỏ field.
    it.each<[string, unknown]>([
      ['name', undefined],
      ['name', 'A'],
      ['name', 'a'.repeat(51)],
      ['username', { $ne: null }],
      ['username', 'abc'],
      ['username', 'a'.repeat(21)],
      ['username', 'nguyen-van-a'],
      ['email', 'khong-phai-email'],
      ['password', 'weak'],
      ['password', 'abcdef1!'],
      ['password', 'Abcdefg1'],
      ['password', `Abcdef1!${'a'.repeat(13)}`],
      ['gender', undefined],
      ['gender', 'x'],
      ['phoneNumber', '12345'],
      ['phoneNumber', '09 1234 5678'],
      ['phoneNumber', 912345678],
      ['dateOfBirth', 'hôm qua'],
      ['dateOfBirth', new Date(Date.now() + 86_400_000).toISOString()],
      ['avatarUrl', 'anh.png'],
    ])('refuses %s = %j', async (field, value) => {
      const res = await signUp({ [field]: value }).expect(400);
      expect(JSON.stringify(res.body.message).toLowerCase()).toContain(
        field.toLowerCase(),
      );
      expect(userModel.docs).toHaveLength(0);
    });

    it.each<[string, unknown]>([
      ['phoneNumber', undefined],
      ['phoneNumber', '1234567'],
      ['phoneNumber', '+84123456789'],
      ['dateOfBirth', undefined],
      ['username', 'a_1B'],
      ['avatarUrl', 'blob:http://localhost:3000/0b2c'],
      ['email', 'sv.gia@example.invalid'],
    ])('accepts %s = %j', async (field, value) => {
      await signUp({ [field]: value }).expect(201);
    });
  });

  describe('answers that do not tell whether an account exists', () => {
    const email = registerPayload.email;
    const login = (identifier: string, password: string) =>
      http().post('/auth/login').send({ identifier, password });
    const forgot = (address: string) =>
      http().post('/auth/forgot-password').send({ email: address });

    beforeEach(async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      await http().post('/auth/signup').send(registerPayload).expect(201);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('login answers the same for an unknown account and a wrong password, after the same work', async () => {
      const compare = jest.spyOn(bcrypt, 'compare');
      const wrong = await login(email, 'Sai-mat-khau1!').expect(400);
      const unknown = await login('khong-co', 'Sai-mat-khau1!').expect(400);
      expect(unknown.body).toEqual(wrong.body);
      expect(compare).toHaveBeenCalledTimes(2);
      const costs = compare.mock.calls.map(([, hash]) =>
        bcrypt.getRounds(String(hash)),
      );
      expect(costs).toEqual([10, 10]);
      expect(refreshTokenModel.docs).toHaveLength(0);
    });

    // Việc tạo link và gửi thư chạy sau câu trả lời.
    const eventually = async (check: () => boolean) => {
      for (let i = 0; i < 200 && !check(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      expect(check()).toBe(true);
    };
    const logged = () =>
      JSON.stringify(jest.mocked(Logger.prototype.error).mock.calls);

    it('forgot-password answers the same with and without an account', async () => {
      const unknown = await forgot('khong-co@example.invalid').expect(201);
      const known = await forgot(email).expect(201);
      expect(unknown.body).toEqual(known.body);
      await eventually(() => sendMail.mock.calls.length > 0);
      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(sendMail.mock.calls[0][0]).toBe(email);
      const [{ token }] = resetTokenModel.docs;
      expect(sendMail.mock.calls[0][2]).toContain(token);
      expect(logged()).toBe('[]');
    });

    it.each(['findOne', 'updateOne'])(
      'forgot-password answers before the database does (%s)',
      async (method) => {
        let release: () => void;
        const released = new Promise<void>((resolve) => (release = resolve));
        const model = method === 'findOne' ? userModel : resetTokenModel;
        const real = model[method].getMockImplementation();
        model[method].mockImplementation((...args: any[]) => ({
          then: (ok: any, bad: any) =>
            released.then(() => real(...args)).then(ok, bad),
        }));
        const known = await forgot(email).timeout(2000).expect(201);
        const unknown = await forgot('khong-co@example.invalid')
          .timeout(2000)
          .expect(201);
        expect(known.body).toEqual(unknown.body);
        expect(sendMail).not.toHaveBeenCalled();
        release();
        await eventually(() => sendMail.mock.calls.length === 1);
      },
    );

    it.each<[string, () => void]>([
      [
        'the lookup',
        () =>
          userModel.findOne.mockImplementation(() =>
            Promise.reject(new Error(`no answer for ${email}`)),
          ),
      ],
      [
        'the mail',
        () => sendMail.mockRejectedValue(new Error(`cannot reach ${email}`)),
      ],
    ])('a failure of %s is logged without the address', async (_, breakIt) => {
      breakIt();
      await forgot(email).expect(201);
      await eventually(() => logged().includes('reset_mail_failed'));
      expect(logged()).not.toContain(email);
      expect(logged()).not.toMatch(/no answer|cannot reach/);
    });
  });

  describe('POST /auth/refresh', () => {
    const userId = newId();
    const seedRefreshToken = () =>
      refreshTokenModel.docs.push({
        _id: newId(),
        userId,
        token: 'refresh-token-1',
        expiresAt: new Date(Date.now() + 60_000),
      });
    const refresh = () =>
      http()
        .post('/auth/refresh')
        .set('Cookie', 'refreshToken=refresh-token-1');

    beforeEach(() => {
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
      jest.mocked(console.log).mockRestore();
    });

    it('cấp token mới mà không ghi token hay payload ra log', async () => {
      userModel.docs.push({
        _id: userId,
        role: 'user',
        name: 'A',
        email: 'a@example.com',
      });
      seedRefreshToken();

      const res = await refresh().expect(201);

      expect(String(res.headers['set-cookie'])).toContain('accessToken=');
      expect(console.log).not.toHaveBeenCalled();
    });

    // cookie-parser đổi `j:{...}` thành object.
    it('does not take a query operator as the refresh token', async () => {
      userModel.docs.push({ _id: userId, role: 'user' });
      seedRefreshToken();
      const res = await http()
        .post('/auth/refresh')
        .set('Cookie', `refreshToken=${encodeURIComponent('j:{"$ne":"x"}')}`)
        .expect(400);
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('trả 400 thay vì crash khi user của refresh token đã bị xoá', async () => {
      seedRefreshToken();

      const res = await refresh().expect(400);

      expect(res.body.message).toBe('Invalid refresh token');
    });

    it.each([
      ['false', false],
      ['true', true],
    ])(
      'COOKIE_SECURE=%s decides the Secure flag in production',
      async (value, secure) => {
        const { NODE_ENV, COOKIE_SECURE } = process.env;
        await app.close();
        process.env.NODE_ENV = 'production';
        process.env.COOKIE_SECURE = value;
        try {
          await boot();
        } finally {
          process.env.NODE_ENV = NODE_ENV;
          if (COOKIE_SECURE === undefined) delete process.env.COOKIE_SECURE;
          else process.env.COOKIE_SECURE = COOKIE_SECURE;
        }
        await http().post('/auth/signup').send(registerPayload).expect(201);
        const [user] = userModel.docs;
        Object.assign(user, { _id: userId, toObject: () => ({ ...user }) });
        seedRefreshToken();

        const res = await refresh().expect(201);

        const cookies = res.headers['set-cookie'] as unknown as string[];
        expect(cookies).toHaveLength(2);
        const login = await http()
          .post('/auth/login')
          .send({ identifier: 'nguyenvana', password: 'Abcdef1!' })
          .expect(201);
        const loginCookies = login.headers['set-cookie'] as unknown as string[];
        expect(loginCookies).toHaveLength(2);
        for (const cookie of [...cookies, ...loginCookies]) {
          expect(/; Secure/.test(cookie)).toBe(secure);
        }
      },
    );
  });
});
