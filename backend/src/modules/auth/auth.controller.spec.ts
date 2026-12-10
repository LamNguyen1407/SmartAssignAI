import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailService } from '../email/email.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { User } from 'src/model/schemas/user.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { fakeModel } from '../../../test/helpers/fake-model';
import { TEST_JWT_SECRET } from '../../../test/helpers/auth';

describe('AuthController (HTTP)', () => {
  let app: INestApplication;
  let userModel: any;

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

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    userModel = fakeModel();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        JwtModule.register({ secret: TEST_JWT_SECRET }),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        JwtStrategy,
        // Boundary SMTP: không gửi mail thật.
        { provide: EmailService, useValue: { sendMail: jest.fn() } },
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(RefreshToken.name), useValue: fakeModel() },
        { provide: getModelToken(ResetToken.name), useValue: fakeModel() },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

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
});
