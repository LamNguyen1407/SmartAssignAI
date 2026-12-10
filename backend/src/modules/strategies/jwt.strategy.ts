import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-jwt';
import { Request } from 'express';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(configService: ConfigService) {
    super({
      // Lấy token từ cookie thay vì từ header
      jwtFromRequest: (req: Request) => {
        if (req && req.cookies) {
          return req.cookies['accessToken'];
        }
        return null;
      },
      ignoreExpiration: false,
      // Thiếu JWT_SECRET thì ném lỗi ngay khi khởi tạo, app dừng lúc khởi động.
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  // validate() được gọi khi token hợp lệ → req.user = giá trị return ở đây
  async validate(payload: any) {
    return {
      userId: payload.sub,
      role: payload.role,
      name: payload.name,
      email: payload.email,
    };
  }
}
