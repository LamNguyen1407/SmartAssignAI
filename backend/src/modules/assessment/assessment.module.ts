import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ASSESSMENT_CONFIG,
  resolveAssessmentConfig,
} from 'src/config/assessment';
import { Course, CourseSchema } from 'src/model/schemas/course.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { CheckConfigModule } from '../check-config/check-config.module';
import { CriterionModule } from '../criterion/criterion.module';
import { AssessmentSnapshotService } from './assessment-snapshot.service';

// Không import SubmissionModule: SubmissionModule dùng module này. AssessmentSubmissionService cần
// SubmissionService nên được khai báo ở SubmissionModule, cạnh route nộp bài.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Course.name, schema: CourseSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
    ]),
    AssignmentModule,
    CheckConfigModule,
    CriterionModule,
  ],
  providers: [
    { provide: ASSESSMENT_CONFIG, useFactory: () => resolveAssessmentConfig() },
    AssessmentSnapshotService,
  ],
  exports: [ASSESSMENT_CONFIG, AssessmentSnapshotService],
})
export class AssessmentModule {}
