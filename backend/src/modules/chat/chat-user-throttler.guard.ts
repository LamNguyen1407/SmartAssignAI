import { Injectable } from '@nestjs/common';
import { apiError } from 'src/common/api-error';
import { NamedThrottlerGuard } from 'src/common/named-throttler.guard';

// Phải đứng sau `AuthJwtGuard`: đếm theo `req.user.userId`.
@Injectable()
export class ChatUserThrottlerGuard extends NamedThrottlerGuard {
  protected readonly throttlerName = 'chat-user';

  protected async getTracker(req: {
    user: { userId: string };
  }): Promise<string> {
    return String(req.user.userId);
  }

  protected limitError() {
    return apiError(
      'user_rate_limited',
      'Bạn gửi câu hỏi quá nhanh, hãy đợi khoảng một phút.',
    );
  }
}
