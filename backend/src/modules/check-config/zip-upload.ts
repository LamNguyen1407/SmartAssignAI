import { Logger } from '@nestjs/common';
import { apiError } from 'src/common/api-error';
import { decodeFilename } from '../assignment/spec-version.service';
import { FileStorage } from '../storage/file-storage';

export function requireZipFile(file: Express.Multer.File | undefined): {
  filename: string;
  data: Buffer;
} {
  if (!file) throw apiError('invalid_zip', 'Thiếu file zip (field "file")');
  return { filename: decodeFilename(file.originalname), data: file.buffer };
}

// Lưu file rồi ghi bản ghi trỏ tới nó; ghi bản ghi hỏng thì xoá file vừa lưu.
export async function saveFileWithRecord<T>(
  storage: FileStorage,
  logger: Logger,
  file: { filename: string; data: Buffer; metadata: Record<string, string> },
  writeRecord: (storageId: string) => Promise<T>,
): Promise<T> {
  const storageId = await storage.save(file.filename, file.data, file.metadata);
  try {
    return await writeRecord(storageId);
  } catch (error) {
    await storage.delete(storageId).catch((cleanupError) => {
      logger.warn(
        `Không xoá được file GridFS mồ côi storageId=${storageId}: ${cleanupError.message}`,
      );
    });
    throw error;
  }
}
