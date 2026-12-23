import { Types } from 'mongoose';
import { FileStorage } from '../../src/modules/storage/file-storage';

// FileStorage trong bộ nhớ cho test.
export class FakeFileStorage extends FileStorage {
  files = new Map<string, Buffer>();
  metadata = new Map<string, Record<string, string>>();
  failNextSave = false;

  async save(
    filename: string,
    data: Buffer,
    metadata: Record<string, string>,
  ): Promise<string> {
    if (this.failNextSave) {
      this.failNextSave = false;
      throw new Error('storage down');
    }
    const id = new Types.ObjectId().toHexString();
    this.files.set(id, data);
    this.metadata.set(id, { filename, ...metadata });
    return id;
  }

  async read(storageId: string): Promise<Buffer | null> {
    return this.files.get(storageId) ?? null;
  }

  async delete(storageId: string): Promise<void> {
    this.files.delete(storageId);
    this.metadata.delete(storageId);
  }
}
