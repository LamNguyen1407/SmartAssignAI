import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  CHECK_CONFIG_LIMITS,
  resolveCheckConfigLimits,
} from 'src/config/check-config';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { CheckConfigController } from './check-config.controller';
import { CheckConfigService } from './check-config.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Assignment.name, schema: AssignmentSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
    ]),
    AssignmentModule,
  ],
  controllers: [CheckConfigController],
  providers: [
    {
      provide: CHECK_CONFIG_LIMITS,
      useFactory: () => resolveCheckConfigLimits(),
    },
    CheckConfigService,
  ],
  exports: [CheckConfigService],
})
export class CheckConfigModule {}
