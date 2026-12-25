// Đọc một biến số nguyên. Vắng hoặc trống thì dùng `fallback`; hỏng hay ngoài khoảng thì ghi tên
// biến (không ghi giá trị) vào `bad` để người gọi báo một lần.
export function positiveInt(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  bad: string[],
  { min = 1, max }: { min?: number; max?: number } = {},
): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(value) ||
    value < min ||
    (max !== undefined && value > max)
  ) {
    bad.push(name);
    return fallback;
  }
  return value;
}
