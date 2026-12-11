import { createHmac } from 'crypto';

// Mã tham chiếu ổn định, không đảo ngược được (F9): mỗi mục đích một secret.
export function hmacRef(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex').slice(0, 32);
}
