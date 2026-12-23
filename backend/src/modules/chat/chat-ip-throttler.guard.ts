import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { Response } from 'express';
import { apiError } from 'src/common/api-error';

// Theo @nestjs/throttler 6.8.0 đã cài (dist/throttler.guard.js, throttler.service.js):
// - bị chặn thì guard gọi `throwThrottlingException(context, detail)`;
// - nhận diện client bằng `req.ip` (IPv6 gộp theo tiền tố mạng), nên theo `trust proxy`;
// - `timeToExpire`, `timeToBlockExpire` tính bằng giây, còn `ttl` của cấu hình là mili giây;
// - header guard tự đặt có hậu tố tên throttler (`Retry-After-chat-ip`, `X-RateLimit-*-chat-ip`),
//   nên `Retry-After` chuẩn phải đặt ở đây;
// - `forRootAsync({ useFactory })` nhận mảng throttler hoặc `{ throttlers }`.
@Injectable()
export class ChatIpThrottlerGuard extends ThrottlerGuard {
  protected async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const seconds = Math.max(1, Math.ceil(detail.timeToBlockExpire));
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(seconds));
    throw apiError(
      'ip_rate_limited',
      'Có quá nhiều yêu cầu từ mạng của bạn, hãy thử lại sau ít phút.',
    );
  }
}
