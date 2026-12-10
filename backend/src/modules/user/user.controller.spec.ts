import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { getModelToken } from '@nestjs/mongoose';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { Role, User } from 'src/model/schemas/user.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';

describe('UserController (HTTP)', () => {
  let app: INestApplication;
  let userModel: any;

  const admin = { userId: newId(), role: Role.ADMIN };
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const newLecturer = {
    name: 'Giảng viên B',
    username: 'giangvienb',
    email: 'b@example.com',
    password: 'Abcdef1!',
    gender: 'female',
    role: Role.LECTURE,
  };

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    userModel = fakeModel();

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [UserController],
      providers: [
        UserService,
        JwtStrategy,
        { provide: HttpService, useValue: {} },
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(ResetToken.name), useValue: fakeModel() },
        { provide: getModelToken(RefreshToken.name), useValue: fakeModel() },
        { provide: getModelToken(ChatSession.name), useValue: fakeModel() },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app.close();
  });

  const create = () => request(app.getHttpServer()).post('/user');

  describe('POST /user', () => {
    it('trả 401 khi chưa đăng nhập', async () => {
      await create().send(newLecturer).expect(401);
      expect(userModel.docs).toHaveLength(0);
    });

    it('trả 403 với giảng viên', async () => {
      await create()
        .set('Cookie', authCookie(lecturer))
        .send(newLecturer)
        .expect(403);
      expect(userModel.docs).toHaveLength(0);
    });

    it('cho admin tạo tài khoản kèm vai trò', async () => {
      await create()
        .set('Cookie', authCookie(admin))
        .send(newLecturer)
        .expect(201);
      expect(userModel.docs[0].role).toBe(Role.LECTURE);
    });
  });
});
