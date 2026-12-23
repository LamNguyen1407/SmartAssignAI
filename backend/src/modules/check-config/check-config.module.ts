import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import {
  CHECK_CONFIG_LIMITS,
  resolveCheckConfigLimits,
  zipUploadLimits,
} from 'src/config/check-config';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import { Criterion, CriterionSchema } from 'src/model/schemas/criterion.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import { TestGroup, TestGroupSchema } from 'src/model/schemas/testGroup.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { StorageModule } from '../storage/storage.module';
import { CheckConfigController } from './check-config.controller';
import { CheckConfigService } from './check-config.service';
import { StarterService } from './starter.service';
import { TestGroupService } from './test-group.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Assignment.name, schema: AssignmentSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
      { name: TestGroup.name, schema: TestGroupSchema },
      { name: Criterion.name, schema: CriterionSchema },
    ]),
    // FileInterceptor trộn tuỳ chọn của module này (giới hạn kích thước, số file, số field).
    MulterModule.registerAsync({
      useFactory: () => ({
        limits: zipUploadLimits(resolveCheckConfigLimits()),
      }),
    }),
    AssignmentModule,
    StorageModule,
  ],
  controllers: [CheckConfigController],
  providers: [
    {
      provide: CHECK_CONFIG_LIMITS,
      useFactory: () => resolveCheckConfigLimits(),
    },
    CheckConfigService,
    StarterService,
    TestGroupService,
  ],
  exports: [CheckConfigService, TestGroupService],
})
export class CheckConfigModule {}
