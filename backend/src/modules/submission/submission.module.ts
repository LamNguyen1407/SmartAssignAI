import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import {
  resolveSelfCheckConfig,
  SELF_CHECK_CONFIG,
} from 'src/config/self-check';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import {
  SelfCheckQuota,
  SelfCheckQuotaSchema,
} from 'src/model/schemas/selfCheckQuota.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { User, UserSchema } from 'src/model/schemas/user.schema';
import { AssessmentSubmissionService } from '../assessment/assessment-submission.service';
import { AssessmentModule } from '../assessment/assessment.module';
import { AssignmentModule } from '../assignment/assignment.module';
import { CheckConfigModule } from '../check-config/check-config.module';
import { MeModule } from '../me/me.module';
import { StorageModule } from '../storage/storage.module';
import {
  SELF_CHECK_CLOCK,
  SelfCheckQuotaService,
} from './self-check-quota.service';
import { SelfCheckController } from './self-check.controller';
import { SubmissionController } from './submission.controller';
import { SubmissionService, submitUploadLimits } from './submission.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Assignment.name, schema: AssignmentSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
      { name: SelfCheckQuota.name, schema: SelfCheckQuotaSchema },
      { name: Submission.name, schema: SubmissionSchema },
      { name: User.name, schema: UserSchema },
    ]),
    // FilesInterceptor trộn tuỳ chọn của module này (giới hạn kích thước, số file, số field).
    MulterModule.registerAsync({
      useFactory: () => ({
        limits: submitUploadLimits(resolveSelfCheckConfig()),
      }),
    }),
    AssessmentModule,
    AssignmentModule,
    CheckConfigModule,
    MeModule,
    StorageModule,
  ],
  controllers: [SelfCheckController, SubmissionController],
  providers: [
    { provide: SELF_CHECK_CONFIG, useFactory: () => resolveSelfCheckConfig() },
    { provide: SELF_CHECK_CLOCK, useValue: () => new Date() },
    SelfCheckQuotaService,
    SubmissionService,
    AssessmentSubmissionService,
  ],
  exports: [SELF_CHECK_CONFIG, SubmissionService],
})
export class SubmissionModule {}
