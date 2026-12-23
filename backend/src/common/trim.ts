import { Transform } from 'class-transformer';

// Bỏ khoảng trắng hai đầu; route phải dùng `ValidationPipe({ transform: true })`.
export const Trim = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
