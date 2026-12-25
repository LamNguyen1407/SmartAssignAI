import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { getModelToken } from '@nestjs/mongoose';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import * as bcrypt from 'bcrypt';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { Role, User } from 'src/model/schemas/user.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Notification } from 'src/model/schemas/notification.schema';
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
        { provide: getModelToken(Message.name), useValue: fakeModel() },
        { provide: getModelToken(Notification.name), useValue: fakeModel() },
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

    it('chỉ lưu field của form tạo người dùng, mật khẩu đã hash', async () => {
      await create()
        .set('Cookie', authCookie(admin))
        .send({
          ...newLecturer,
          phoneNumber: '0912345678',
          dateOfBirth: '2000-01-02T00:00:00.000Z',
          confirmPassword: newLecturer.password,
          llmConsentAt: '2026-12-13T00:00:00.000Z',
          llmConsentVersion: 99,
          isEmailVerified: true,
        })
        .expect(201);
      const doc = userModel.docs[0];
      expect(Object.keys(doc).sort()).toEqual(
        [
          '_id',
          'name',
          'username',
          'email',
          'password',
          'gender',
          'phoneNumber',
          'dateOfBirth',
          'role',
          'createdAt',
          'updatedAt',
        ].sort(),
      );
      expect(await bcrypt.compare(newLecturer.password, doc.password)).toBe(
        true,
      );
    });
  });

  describe('PATCH /user', () => {
    const edit = () => request(app.getHttpServer()).patch('/user');
    const target = {
      _id: newId(),
      name: 'Sinh viên A',
      username: 'sinhviena',
      email: 'a@example.com',
      password: 'hash-cu',
      gender: 'male',
      role: Role.USER,
      llmConsentAt: null,
      llmConsentVersion: null,
    };

    beforeEach(() => {
      userModel.docs.push({ ...target });
    });

    it('trả 403 với giảng viên', async () => {
      await edit()
        .set('Cookie', authCookie(lecturer))
        .send({ id: target._id, name: 'Tên mới' })
        .expect(403);
      expect(userModel.docs[0].name).toBe(target.name);
    });

    it.each([{ $ne: null }, undefined, 'not-an-id'])(
      'trả 400 với id %j và không sửa ai',
      async (id) => {
        await edit()
          .set('Cookie', authCookie(admin))
          .send({ id, name: 'Tên mới', role: Role.ADMIN })
          .expect(400);
        expect(userModel.docs[0]).toEqual(target);
      },
    );

    it('sửa field của form sửa người dùng, không sửa mật khẩu, email hay đồng ý LLM', async () => {
      await edit()
        .set('Cookie', authCookie(admin))
        .send({
          id: target._id,
          name: 'Tên mới',
          gender: 'female',
          phoneNumber: '0987654321',
          dateOfBirth: null,
          role: Role.LECTURE,
          password: 'MatKhauMoi1!',
          email: 'khac@example.com',
          llmConsentAt: '2026-12-13T00:00:00.000Z',
          llmConsentVersion: 99,
          isEmailVerified: true,
        })
        .expect(200);
      expect(userModel.docs[0]).toEqual({
        ...target,
        name: 'Tên mới',
        gender: 'female',
        phoneNumber: '0987654321',
        dateOfBirth: null,
        role: Role.LECTURE,
      });
    });
  });
});
