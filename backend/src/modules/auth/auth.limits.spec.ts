import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import * as request from 'supertest';
import { configureApp } from 'src/app.setup';
import {
  AuthLimitsConfig,
  authThrottlers,
  resolveAuthLimitsConfig,
} from 'src/config/auth-limits';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { newId } from '../../../test/helpers/fake-model';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

const START = Date.now();

describe('limits of /auth', () => {
  let app: NestExpressApplication;
  let auth: Record<string, jest.Mock>;
  let logged: unknown[][];

  async function boot(
    limits: Partial<AuthLimitsConfig> = {},
    env: NodeJS.ProcessEnv = {},
  ) {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    const tokens = { accessToken: 'a', refreshToken: 'r' };
    auth = {
      login: jest.fn(async () => ({ ...tokens, userWithoutPassword: {} })),
      signUp: jest.fn(async () => ({})),
      refreshTokens: jest.fn(async () => tokens),
      forgotPassword: jest.fn(async () => ({})),
      resetPassword: jest.fn(async () => ({})),
      changePassword: jest.fn(async () => ({})),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        ThrottlerModule.forRoot(
          authThrottlers({ ...resolveAuthLimitsConfig({}), ...limits }),
        ),
      ],
      controllers: [AuthController],
      providers: [JwtStrategy, { provide: AuthService, useValue: auth }],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, env);
    await listenLocal(app);
  }

  beforeEach(() => {
    logged = [];
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args));
    }
  });

  afterEach(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  const post = (path: string, body: object, ip?: string) => {
    const call = request(app.getHttpServer()).post(`/auth/${path}`);
    if (ip) call.set('X-Forwarded-For', ip);
    return call.send(body);
  };
  const login = (identifier: unknown, ip?: string) =>
    post('login', { identifier, password: 'Abcdef1!' }, ip);

  const signUp = (n = 1) =>
    post('signup', {
      name: 'Sinh viên',
      username: `sv0${n}`,
      email: `sv0${n}@example.invalid`,
      password: 'Abcdef1!',
      gender: 'other',
    });
  // Chỉ dời `Date.now` mà bộ đếm đọc; bộ hẹn giờ của HTTP chạy thật.
  const atMinute = (minute: number) => {
    jest.spyOn(Date, 'now').mockReturnValue(START + minute * 60_000);
  };

  const expectLimited = (res: request.Response) => {
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      statusCode: 429,
      code: 'auth_rate_limited',
      message: 'Bạn thử quá nhiều lần, hãy đợi rồi thử lại.',
    });
    expect(res.headers['retry-after']).toMatch(/^[1-9]\d*$/);
  };

  it('the eleventh login in a minute is refused', async () => {
    await boot();
    const spellings = ['sv01@example.invalid', ' SV01@example.invalid '];
    for (let i = 0; i < 10; i++) {
      expect((await login(spellings[i % 2])).status).toBe(201);
    }
    expectLimited(await login('Sv01@Example.invalid'));
    expect(auth.login).toHaveBeenCalledTimes(10);
    expect(JSON.stringify(logged).toLowerCase()).not.toContain('sv01');
  });

  it('the account limit follows the account across addresses', async () => {
    await boot({ accountPerMinute: 2 }, { TRUST_PROXY_HOPS: '1' });
    await login('sv01', '203.0.113.1');
    await login('sv01', '203.0.113.2');
    expectLimited(await login('sv01', '203.0.113.3'));
  });

  it('another account is not affected', async () => {
    await boot({ accountPerMinute: 1 });
    await login('sv01');
    expectLimited(await login('sv01'));
    expect((await login('sv02')).status).toBe(201);
  });

  it('one address cannot try many accounts', async () => {
    await boot({ ipPerMinute: 3 });
    for (const id of ['sv01', 'sv02', 'sv03']) {
      expect((await login(id)).status).toBe(201);
    }
    expectLimited(await login('sv04'));
    expect(auth.login).toHaveBeenCalledTimes(3);
  });

  it.each([undefined, { $ne: null }, '  '])(
    'a login without a usable identifier counts by address (%j)',
    async (identifier) => {
      await boot({ accountPerMinute: 2 });
      await login(identifier);
      await login(identifier);
      expectLimited(await login(identifier));
    },
  );

  it('a blocked reset request sends no mail', async () => {
    await boot({ accountPerMinute: 1 });
    const forgot = (email: string) => post('forgot-password', { email });
    for (let i = 0; i < 5; i++) {
      expect((await forgot('sv01@example.invalid')).status).toBe(201);
    }
    const limited = await forgot('SV01@example.invalid');
    expectLimited(limited);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(3500);
    expect(auth.forgotPassword).toHaveBeenCalledTimes(5);
    expect((await forgot('sv02@example.invalid')).status).toBe(201);
  });

  it('an extra field cannot hide the account being tried', async () => {
    await boot({ accountPerMinute: 1 });
    const email = 'sv01@example.invalid';
    for (let i = 0; i < 5; i++) {
      await post('forgot-password', { email, identifier: `x${i}` });
    }
    expectLimited(await post('forgot-password', { email, identifier: 'x9' }));
    const body = { identifier: 'sv01', password: 'x' };
    await post('login', { ...body, email: 'x1' });
    expectLimited(await post('login', { ...body, email: 'x2' }));
  });

  it('password resets are limited by address', async () => {
    await boot({ ipPerMinute: 1, accountPerMinute: 1 });
    await post('reset-password', {});
    expectLimited(await post('reset-password', {}));
  });

  it('guessing the current password is limited per signed-in account', async () => {
    await boot({ accountPerMinute: 2 });
    const [first, second] = [newId(), newId()];
    const change = (userId: string) =>
      post('change-password', {
        oldPassword: 'Sai-mat-khau1!',
        newPassword: 'Moi-mat-khau1!',
      }).set('Cookie', authCookie({ userId, role: Role.USER }));
    expect((await change(first)).status).toBe(201);
    expect((await change(first)).status).toBe(201);
    expectLimited(await change(first));
    expect(auth.changePassword).toHaveBeenCalledTimes(2);
    expect((await change(second)).status).toBe(201);
    expect((await post('change-password', {})).status).toBe(401);
  });

  it('sign-up has its own hourly limit', async () => {
    await boot({ signupIpPerHour: 2 });
    expect((await signUp(1)).status).toBe(201);
    expect((await signUp(2)).status).toBe(201);
    const limited = await signUp(3);
    expectLimited(limited);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(3500);
    expect(auth.signUp).toHaveBeenCalledTimes(2);
  });

  it('sign-up opens again once the oldest attempt is an hour old', async () => {
    await boot({ signupIpPerHour: 2 });
    atMinute(0);
    expect((await signUp(1)).status).toBe(201);
    atMinute(30);
    expect((await signUp(2)).status).toBe(201);
    atMinute(59);
    const limited = await signUp(3);
    expectLimited(limited);
    expect(limited.headers['retry-after']).toBe('60');
    atMinute(61);
    expect((await signUp(3)).status).toBe(201);
    expectLimited(await signUp(4));
    atMinute(91);
    expect((await signUp(4)).status).toBe(201);
  });

  it('refused logins do not keep an address blocked', async () => {
    await boot({ ipPerMinute: 2 });
    atMinute(0);
    await login('sv01');
    await login('sv02');
    atMinute(0.9);
    expectLimited(await login('sv03'));
    atMinute(1.1);
    expect((await login('sv03')).status).toBe(201);
  });

  it('signup and login do not share a counter', async () => {
    await boot({ signupIpPerHour: 1, ipPerMinute: 1 });
    expect((await signUp()).status).toBe(201);
    expect((await login('sv01')).status).toBe(201);
    expectLimited(await signUp());
    expectLimited(await login('sv02'));
  });

  it('refresh is not limited', async () => {
    await boot({ ipPerMinute: 1, accountPerMinute: 1, signupIpPerHour: 1 });
    for (let i = 0; i < 4; i++) {
      expect((await post('refresh', {})).status).toBe(201);
    }
  });
});
