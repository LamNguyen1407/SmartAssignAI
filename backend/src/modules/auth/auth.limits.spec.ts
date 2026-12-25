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
import { listenLocal, TEST_JWT_SECRET } from '../../../test/helpers/auth';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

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
    expect((await forgot('sv01@example.invalid')).status).toBe(201);
    expectLimited(await forgot('SV01@example.invalid'));
    expect(auth.forgotPassword).toHaveBeenCalledTimes(1);
  });

  it('an extra field cannot hide the account being tried', async () => {
    await boot({ accountPerMinute: 1 });
    const email = 'sv01@example.invalid';
    await post('forgot-password', { email, identifier: 'x1' });
    expectLimited(await post('forgot-password', { email, identifier: 'x2' }));
    const body = { identifier: 'sv01', password: 'x' };
    await post('login', { ...body, email: 'x1' });
    expectLimited(await post('login', { ...body, email: 'x2' }));
  });

  it('password resets are limited by address', async () => {
    await boot({ ipPerMinute: 1, accountPerMinute: 1 });
    await post('reset-password', {});
    expectLimited(await post('reset-password', {}));
  });

  it('sign-up has its own hourly limit', async () => {
    await boot({ signupIpPerHour: 2 });
    const signUp = (n: number) => post('signup', { username: `sv0${n}` });
    expect((await signUp(1)).status).toBe(201);
    expect((await signUp(2)).status).toBe(201);
    const limited = await signUp(3);
    expectLimited(limited);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(3500);
    expect(auth.signUp).toHaveBeenCalledTimes(2);
  });

  it('signup and login do not share a counter', async () => {
    await boot({ signupIpPerHour: 1, ipPerMinute: 1 });
    expect((await post('signup', {})).status).toBe(201);
    expect((await login('sv01')).status).toBe(201);
    expectLimited(await post('signup', {}));
    expectLimited(await login('sv02'));
  });

  it('refresh is not limited', async () => {
    await boot({ ipPerMinute: 1, accountPerMinute: 1, signupIpPerHour: 1 });
    for (let i = 0; i < 4; i++) {
      expect((await post('refresh', {})).status).toBe(201);
    }
  });
});
