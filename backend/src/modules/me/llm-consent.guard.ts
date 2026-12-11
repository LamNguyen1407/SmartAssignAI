import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { apiError } from 'src/common/api-error';
import { ConsentService } from './consent.service';

// Chặn route làm đề tới nhà cung cấp LLM khi người dùng chưa đồng ý phiên bản hiện hành.
@Injectable()
export class LlmConsentGuard implements CanActivate {
  constructor(private readonly consent: ConsentService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (!(await this.consent.hasConsented(req.user.userId))) {
      throw apiError(
        'llm_consent_required',
        'Cần đồng ý gửi dữ liệu cho nhà cung cấp LLM trước khi dùng chức năng này',
      );
    }
    return true;
  }
}
