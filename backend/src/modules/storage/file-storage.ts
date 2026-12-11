// Boundary lưu file nhị phân (GridFS). `delete` không lỗi khi file đã mất.
export abstract class FileStorage {
  abstract save(
    filename: string,
    data: Buffer,
    metadata: Record<string, string>,
  ): Promise<string>;

  abstract delete(storageId: string): Promise<void>;
}
