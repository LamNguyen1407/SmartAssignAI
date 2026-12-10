import { INestApplication } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { Role } from 'src/model/schemas/user.schema';

export const TEST_JWT_SECRET = 'test-jwt-secret';

// Cookie accessToken giống cookie mà auth.controller đặt sau khi đăng nhập.
export function authCookie(user: { userId: string; role: Role }) {
  const token = jwt.sign(
    {
      sub: user.userId,
      role: user.role,
      name: 'Test',
      email: 'test@example.com',
    },
    TEST_JWT_SECRET,
  );
  return `accessToken=${token}`;
}

// supertest gọi listen(0) trên `::` rồi kết nối tới 127.0.0.1:port; trên macOS
// một tiến trình khác có thể giữ 127.0.0.1:port và trả lời thay app. Bind sẵn
// 127.0.0.1 (Nest tự init app trong listen) để supertest dùng đúng địa chỉ này.
export async function listenLocal<T extends INestApplication>(
  app: T,
): Promise<T> {
  await app.listen(0, '127.0.0.1');
  return app;
}
