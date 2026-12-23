import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import {
  ASSESSMENT_CONFIG,
  AssessmentConfig,
  bulkUploadLimits,
} from 'src/config/assessment';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { AssessmentModule } from '../assessment/assessment.module';
import { AssignmentModule } from '../assignment/assignment.module';
import { SubmissionModule } from '../submission/submission.module';
import { BulkUploadService } from './bulk-upload.service';
import { BulkController } from './bulk.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Submission.name, schema: SubmissionSchema },
    ]),
    // FileInterceptor trộn tuỳ chọn của module này (giới hạn kích thước, số file, số field).
    MulterModule.registerAsync({
      imports: [AssessmentModule],
      inject: [ASSESSMENT_CONFIG],
      useFactory: (config: AssessmentConfig) => ({
        limits: bulkUploadLimits(config),
      }),
    }),
    AssessmentModule,
    AssignmentModule,
    SubmissionModule,
  ],
  controllers: [BulkController],
  providers: [BulkUploadService],
})
export class BulkModule {}
