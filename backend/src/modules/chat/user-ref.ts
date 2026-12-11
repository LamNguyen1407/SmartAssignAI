import { hmacRef } from 'src/common/hmac-ref';

// `userRef` gửi cho ai-api (K5): thay userId gốc bằng mã không đảo ngược.
export const toUserRef = (userId: string, secret: string): string =>
  hmacRef(secret, userId);
