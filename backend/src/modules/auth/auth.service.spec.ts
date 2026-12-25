import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { AuthService } from './auth.service';
import { EmailService } from '../email/email.service';
import { User } from 'src/model/schemas/user.schema';
import { RefreshToken } from 'src/model/schemas/refreshToken.schema';
import { ResetToken } from 'src/model/schemas/resetToken.schema';
import { everyAccountExists } from '../../../test/helpers/accounts';
import { fakeModel } from '../../../test/helpers/fake-model';

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        everyAccountExists,
        { provide: JwtService, useValue: new JwtService({ secret: 'test' }) },
        { provide: EmailService, useValue: { sendMail: jest.fn() } },
        ...[User, RefreshToken, ResetToken].map((schema) => ({
          provide: getModelToken(schema.name),
          useValue: fakeModel(),
        })),
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
