import { Injectable } from '@nestjs/common';
import { Request } from 'express';
import { apiError } from 'src/common/api-error';
import { NamedThrottlerGuard } from 'src/common/named-throttler.guard';

// Chạy trước `AuthService` nên lần bị chặn không so mật khẩu, không gửi email (C13).
abstract class AuthThrottlerGuard extends NamedThrottlerGuard {
  protected limitError() {
    return apiError(
      'auth_rate_limited',
      'Bạn thử quá nhiều lần, hãy đợi rồi thử lại.',
    );
  }
}

@Injectable()
export class AuthIpThrottlerGuard extends AuthThrottlerGuard {
  protected readonly throttlerName = 'auth-ip';
}

@Injectable()
export class SignupIpThrottlerGuard extends AuthThrottlerGuard {
  protected readonly throttlerName = 'signup-ip';
}

// Đếm theo tài khoản bị thử, dù đến từ nhiều IP. Mỗi route chỉ đọc đúng field mà `AuthService`
// dùng: đọc cả hai thì gửi kèm một field thừa đổi giá trị là né được giới hạn.
@Injectable()
export class LoginAccountThrottlerGuard extends AuthThrottlerGuard {
  protected readonly throttlerName: string = 'auth-account';
  protected readonly field: string = 'identifier';

  protected async getTracker(req: Request): Promise<string> {
    const value: unknown = req.body?.[this.field];
    const account = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return account || super.getTracker(req);
  }
}

@Injectable()
export class ForgotPasswordAccountThrottlerGuard extends LoginAccountThrottlerGuard {
  protected readonly throttlerName = 'forgot-account';
  protected readonly field = 'email';
}

// Phải đứng sau `AuthJwtGuard`: đếm theo tài khoản đang đăng nhập, cùng trần với đăng nhập.
@Injectable()
export class ChangePasswordThrottlerGuard extends AuthThrottlerGuard {
  protected readonly throttlerName = 'auth-account';

  protected async getTracker(req: {
    user: { userId: string };
  }): Promise<string> {
    return String(req.user.userId);
  }
}
