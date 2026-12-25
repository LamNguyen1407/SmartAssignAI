import { Injectable } from '@nestjs/common';
import { isEmail } from 'class-validator';
import * as nodemailer from 'nodemailer';

@Injectable()
export class EmailService {
  private transporter;
  // MAIL_USER có thể chỉ là tên đăng nhập SMTP, không phải địa chỉ mail.
  private readonly sender =
    process.env.MAIL_FROM?.trim() || process.env.MAIL_USER?.trim();

  constructor() {
    const isProd = process.env.NODE_ENV === 'production';
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.ethereal.email',
      port: process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT) : 587,
      secure: false, // true for 465, false for other ports
      auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS,
      },
      tls: isProd
        ? undefined
        : {
            rejectUnauthorized: false,
          },
    });
  }

  async sendMail(to: string, subject: string, html: string) {
    // Thiếu địa chỉ thì nodemailer vẫn gửi, với người gửi rỗng: thư bị từ chối hoặc vào spam.
    if (!isEmail(this.sender)) {
      throw Object.assign(
        new Error('MAIL_FROM hoặc MAIL_USER phải là một địa chỉ mail'),
        { code: 'MAIL_FROM_INVALID' },
      );
    }
    await this.transporter.sendMail({
      from: { name: 'SmartAssignAI System', address: this.sender },
      to,
      subject,
      html,
    });
  }
}
