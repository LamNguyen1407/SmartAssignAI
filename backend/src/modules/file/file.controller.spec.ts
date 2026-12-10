import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { FileController } from './file.controller';
import { FileService } from './file.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { Role } from 'src/model/schemas/user.schema';
import { newId } from '../../../test/helpers/fake-model';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';

describe('FileController (HTTP)', () => {
  let app: INestApplication;

  const admin = { userId: newId(), role: Role.ADMIN };
  const lecturer = { userId: newId(), role: Role.LECTURE };

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [FileController],
      providers: [FileService, JwtStrategy],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app.close();
  });

  describe.each([
    ['GET', '/file'],
    ['GET', '/file/1'],
    ['PATCH', '/file/1'],
    ['DELETE', '/file/1'],
  ])('%s %s', (method, path) => {
    const call = () =>
      request(app.getHttpServer())[method.toLowerCase()](path) as request.Test;

    it('trả 401 khi chưa đăng nhập', async () => {
      await call().expect(401);
    });

    it('trả 403 với giảng viên', async () => {
      await call().set('Cookie', authCookie(lecturer)).expect(403);
    });

    it('cho admin gọi', async () => {
      await call().set('Cookie', authCookie(admin)).expect(200);
    });
  });
});
