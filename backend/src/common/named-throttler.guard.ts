import { ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { Response } from 'express';

// Theo @nestjs/throttler 6.8.0 đã cài (dist/throttler.guard.js, throttler.service.js):
// - guard áp mọi throttler đã đăng ký trong app, nên mỗi guard phải tự lọc lấy phần của mình;
// - bị chặn thì guard gọi `throwThrottlingException(context, detail)`;
// - nhận diện client bằng `req.ip` (IPv6 gộp theo tiền tố mạng), nên theo `trust proxy`;
// - `timeToExpire`, `timeToBlockExpire` tính bằng giây, còn `ttl` của cấu hình là mili giây;
// - header guard tự đặt có hậu tố tên throttler (`Retry-After-chat-ip`, `X-RateLimit-*-chat-ip`),
//   nên `Retry-After` chuẩn phải đặt ở đây;
// - `forRootAsync({ useFactory })` nhận mảng throttler hoặc `{ throttlers }`.
@Injectable()
export abstract class NamedThrottlerGuard extends ThrottlerGuard {
  protected abstract readonly throttlerName: string;
  protected abstract limitError(): HttpException;

  async onModuleInit(): Promise<void> {
    await super.onModuleInit();
    this.throttlers = this.throttlers.filter(
      ({ name }) => name === this.throttlerName,
    );
    // Quên đăng ký thì route mở toang mà không ai biết: dừng ngay lúc khởi động.
    if (this.throttlers.length === 0) {
      throw new Error(`Chưa đăng ký throttler ${this.throttlerName}`);
    }
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const seconds = Math.max(1, Math.ceil(detail.timeToBlockExpire));
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(seconds));
    throw this.limitError();
  }
}
