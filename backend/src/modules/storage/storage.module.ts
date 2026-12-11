import { Module } from '@nestjs/common';
import { FileStorage } from './file-storage';
import { GridFsStorage } from './gridfs-storage';

@Module({
  providers: [{ provide: FileStorage, useClass: GridFsStorage }],
  exports: [FileStorage],
})
export class StorageModule {}
