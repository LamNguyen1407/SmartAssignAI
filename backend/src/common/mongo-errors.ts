const MONGO_DUPLICATE_KEY = 11000;

// Hai lần ghi cùng lúc trên một khoá unique: bên thua nhận lỗi này và đọc lại bản đã có.
export function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === MONGO_DUPLICATE_KEY;
}
