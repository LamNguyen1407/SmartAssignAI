import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ASSESSMENT_CONFIG,
  resolveAssessmentConfig,
} from 'src/config/assessment';
import {
  Assessment,
  AssessmentSchema,
} from 'src/model/schemas/assessment.schema';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import { Course, CourseSchema } from 'src/model/schemas/course.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { CheckConfigModule } from '../check-config/check-config.module';
import { CriterionModule } from '../criterion/criterion.module';
import { AssessmentController } from './assessment.controller';
import { AssessmentReviewService } from './assessment-review.service';
import { AssessmentService } from './assessment.service';
import { AssessmentSnapshotService } from './assessment-snapshot.service';

// Không import SubmissionModule: SubmissionModule dùng module này. AssessmentSubmissionService cần
// SubmissionService nên được khai báo ở SubmissionModule, cạnh route nộp bài.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Assessment.name, schema: AssessmentSchema },
      { name: Assignment.name, schema: AssignmentSchema },
      { name: Course.name, schema: CourseSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
      { name: Submission.name, schema: SubmissionSchema },
    ]),
    AssignmentModule,
    CheckConfigModule,
    CriterionModule,
  ],
  controllers: [AssessmentController],
  providers: [
    { provide: ASSESSMENT_CONFIG, useFactory: () => resolveAssessmentConfig() },
    AssessmentService,
    AssessmentReviewService,
    AssessmentSnapshotService,
  ],
  exports: [ASSESSMENT_CONFIG, AssessmentService, AssessmentSnapshotService],
})
export class AssessmentModule {}
