import { COMPILE_COMMAND_MAX_LENGTH } from 'src/modules/check-config/compile-command';

export interface CheckConfigLimits {
  testZipMaxBytes: number;
  zipMaxEntries: number;
  zipMaxUncompressedBytes: number;
}

export const CHECK_CONFIG_LIMITS = 'CHECK_CONFIG_LIMITS';

type Env = Record<string, string | undefined>;

// Giới hạn của zip giảng viên tải lên (C6). Biến hỏng được gom vào một lỗi chỉ nêu tên biến.
export function resolveCheckConfigLimits(
  env: Env = process.env,
): CheckConfigLimits {
  const bad: string[] = [];

  const positiveInt = (name: string, fallback: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1) {
      bad.push(name);
    }
    return value;
  };

  const limits: CheckConfigLimits = {
    testZipMaxBytes: positiveInt('TEST_ZIP_MAX_BYTES', 10485760),
    zipMaxEntries: positiveInt('TEST_ZIP_MAX_ENTRIES', 2000),
    zipMaxUncompressedBytes: positiveInt(
      'TEST_ZIP_MAX_UNCOMPRESSED_BYTES',
      20971520,
    ),
  };

  if (bad.length > 0) {
    throw new Error(`Cấu hình tự kiểm tra không hợp lệ: ${bad.join(', ')}`);
  }
  return limits;
}

// `fieldSize` tính theo byte nên rộng hơn trần ký tự của lệnh biên dịch; DTO mới quyết định.
export function zipUploadLimits(
  config: Pick<CheckConfigLimits, 'testZipMaxBytes'>,
) {
  return {
    fileSize: config.testZipMaxBytes,
    files: 1,
    fields: 5,
    fieldSize: 4 * COMPILE_COMMAND_MAX_LENGTH,
    // Không form nào dùng tên có ngoặc; `a[4000000000]` thành mảng làm treo cả tiến trình.
    fieldNestingDepth: 0,
  };
}
