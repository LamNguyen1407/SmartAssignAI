import { Injectable } from '@nestjs/common';
import { apiError } from 'src/common/api-error';
import { NamedThrottlerGuard } from 'src/common/named-throttler.guard';

// Đứng trước xác thực (K13): chỉ chặn dò và làm ngập, nên trần rộng cho cả lớp chung một IP.
@Injectable()
export class ChatIpThrottlerGuard extends NamedThrottlerGuard {
  protected readonly throttlerName = 'chat-ip';

  protected limitError() {
    return apiError(
      'ip_rate_limited',
      'Có quá nhiều yêu cầu từ mạng của bạn, hãy thử lại sau ít phút.',
    );
  }
}
