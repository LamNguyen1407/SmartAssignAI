import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import mongoose, { Connection } from 'mongoose';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { FileStorage } from './file-storage';

// GridFS qua driver mà Mongoose mang theo, bucket `documents`.
@Injectable()
export class GridFsStorage extends FileStorage {
  private readonly bucket: mongoose.mongo.GridFSBucket;

  constructor(@InjectConnection() connection: Connection) {
    super();
    this.bucket = new mongoose.mongo.GridFSBucket(connection.db, {
      bucketName: 'documents',
    });
  }

  async save(
    filename: string,
    data: Buffer,
    metadata: Record<string, string>,
  ): Promise<string> {
    const upload = this.bucket.openUploadStream(filename, { metadata });
    await pipeline(Readable.from([data]), upload);
    return upload.id.toHexString();
  }

  async read(storageId: string): Promise<Buffer | null> {
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of this.bucket.openDownloadStream(
        new mongoose.Types.ObjectId(storageId),
      )) {
        chunks.push(chunk as Buffer);
      }
    } catch (error) {
      if (
        error instanceof mongoose.mongo.MongoRuntimeError &&
        error.message.startsWith('FileNotFound')
      ) {
        return null;
      }
      throw error;
    }
    return Buffer.concat(chunks);
  }

  async delete(storageId: string): Promise<void> {
    try {
      await this.bucket.delete(new mongoose.Types.ObjectId(storageId));
    } catch (error) {
      // Xoá lần hai (file đã mất) không phải lỗi.
      if (
        error instanceof mongoose.mongo.MongoRuntimeError &&
        error.message.startsWith('File not found')
      ) {
        return;
      }
      throw error;
    }
  }
}
