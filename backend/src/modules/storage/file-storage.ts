// Boundary lưu file nhị phân (GridFS). File đã mất: `read` trả null, `delete` không lỗi.
export abstract class FileStorage {
  abstract save(
    filename: string,
    data: Buffer,
    metadata: Record<string, string>,
  ): Promise<string>;

  abstract read(storageId: string): Promise<Buffer | null>;

  abstract delete(storageId: string): Promise<void>;
}
