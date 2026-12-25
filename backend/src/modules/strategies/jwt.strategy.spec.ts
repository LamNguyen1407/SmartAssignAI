import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { listenLocal } from '../../../test/helpers/auth';
import { AuthJwtGuard } from '../guards/jwt.guard';
import { JwtStrategy } from './jwt.strategy';

@Controller('probe')
@UseGuards(AuthJwtGuard)
class ProbeController {
  @Get()
  read() {
    return {};
  }
}

describe('JwtStrategy', () => {
  const original = process.env.JWT_SECRET;

  afterEach(() => {
    if (original === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = original;
  });

  const compile = () =>
    Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      providers: [JwtStrategy],
    }).compile();

  it('dừng khởi động với thông báo nêu JWT_SECRET khi thiếu biến', async () => {
    delete process.env.JWT_SECRET;
    await expect(compile()).rejects.toThrow('JWT_SECRET');
  });

  it('khởi động được khi có JWT_SECRET', async () => {
    process.env.JWT_SECRET = 'some-secret';
    const moduleRef = await compile();
    expect(moduleRef.get(JwtStrategy)).toBeInstanceOf(JwtStrategy);
  });

  it('chỉ nhận access token do app ký và còn hạn', async () => {
    process.env.JWT_SECRET = 'some-secret';
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [ProbeController],
      providers: [JwtStrategy],
    }).compile();
    const app: INestApplication = moduleRef.createNestApplication();
    app.use(cookieParser());
    await listenLocal(app);
    try {
      const user = { sub: 'a'.repeat(24), role: 'user' };
      const good = jwt.sign(user, 'some-secret');
      const [header, , signature] = good.split('.');
      const admin = Buffer.from(
        JSON.stringify({ ...user, role: 'admin' }),
      ).toString('base64url');
      const read = async (token: string) =>
        (
          await request(app.getHttpServer())
            .get('/probe')
            .set('Cookie', `accessToken=${token}`)
        ).status;
      expect({
        good: await read(good),
        tampered: await read(`${header}.${admin}.${signature}`),
        unsigned: await read(jwt.sign(user, null, { algorithm: 'none' })),
        otherSecret: await read(jwt.sign(user, 'other-secret')),
        expired: await read(jwt.sign(user, 'some-secret', { expiresIn: -1 })),
        garbage: await read('a.b.c'),
      }).toEqual({
        good: 200,
        tampered: 401,
        unsigned: 401,
        otherSecret: 401,
        expired: 401,
        garbage: 401,
      });
    } finally {
      await app.close();
    }
  });
});
