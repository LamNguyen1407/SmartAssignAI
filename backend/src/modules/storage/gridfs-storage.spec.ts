import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import mongoose, { Connection } from 'mongoose';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { FileStorage } from './file-storage';
import { GridFsStorage } from './gridfs-storage';

describeMongo('GridFsStorage', (uri) => {
  let moduleRef: TestingModule;
  let connection: Connection;
  let storage: FileStorage;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [MongooseModule.forRoot(uri, { dbName: randomDbName() })],
      providers: [{ provide: FileStorage, useClass: GridFsStorage }],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    storage = moduleRef.get(FileStorage);
  });

  afterAll(async () => {
    try {
      await connection?.dropDatabase();
    } finally {
      await moduleRef?.close();
    }
  });

  const readBack = async (id: string) => {
    const bucket = new mongoose.mongo.GridFSBucket(connection.db, {
      bucketName: 'documents',
    });
    const chunks: Buffer[] = [];
    for await (const chunk of bucket.openDownloadStream(
      new mongoose.Types.ObjectId(id),
    )) {
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
  };

  it('saves bytes and reads them back with metadata', async () => {
    const data = Buffer.from('Đề bài: chuẩn hoá biển số xe', 'utf8');
    const id = await storage.save('Đề bài.md', data, { assignmentId: 'a1' });
    expect(id).toMatch(/^[0-9a-f]{24}$/);
    expect((await readBack(id)).equals(data)).toBe(true);
    const file = await connection.db
      .collection('documents.files')
      .findOne({ _id: new mongoose.Types.ObjectId(id) });
    expect(file).toMatchObject({
      filename: 'Đề bài.md',
      metadata: { assignmentId: 'a1' },
    });
  });

  it('reads back what it saved, and null once the file is gone', async () => {
    const data = Buffer.from([0, 255, 10, 200]);
    const id = await storage.save('a.cpp', data, {});
    expect((await storage.read(id)).equals(data)).toBe(true);
    await storage.delete(id);
    await expect(storage.read(id)).resolves.toBeNull();
  });

  it('deletes twice without error', async () => {
    const id = await storage.save('a.txt', Buffer.from('x'), {});
    await storage.delete(id);
    await expect(storage.delete(id)).resolves.toBeUndefined();
    await expect(readBack(id)).rejects.toThrow();
  });
});
