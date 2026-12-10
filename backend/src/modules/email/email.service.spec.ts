import { Test, TestingModule } from '@nestjs/testing';
import * as nodemailer from 'nodemailer';
import { EmailService } from './email.service';

// Boundary SMTP: không mở kết nối thật.
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: jest.fn() })),
}));

describe('EmailService', () => {
  const createService = async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [EmailService],
    }).compile();
    return module.get<EmailService>(EmailService);
  };
  const transportAuth = () =>
    jest.mocked(nodemailer.createTransport).mock.calls[0][0]['auth'];

  beforeEach(() => {
    jest.mocked(nodemailer.createTransport).mockClear();
    delete process.env.MAIL_USER;
    delete process.env.MAIL_PASS;
  });

  it('should be defined', async () => {
    expect(await createService()).toBeDefined();
  });

  it('không dùng tài khoản mail viết cứng khi thiếu MAIL_USER/MAIL_PASS', async () => {
    await createService();
    expect(transportAuth()).toEqual({ user: undefined, pass: undefined });
  });

  it('dùng MAIL_USER/MAIL_PASS từ môi trường', async () => {
    process.env.MAIL_USER = 'mailer@example.com';
    process.env.MAIL_PASS = 'mail-pass';
    await createService();
    expect(transportAuth()).toEqual({
      user: 'mailer@example.com',
      pass: 'mail-pass',
    });
  });
});
