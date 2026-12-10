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
