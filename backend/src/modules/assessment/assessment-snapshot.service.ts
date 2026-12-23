import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { AssignmentDocument } from 'src/model/schemas/assignment.schema';
import { Course, CourseDocument } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { TestGroupService } from '../check-config/test-group.service';
import { CriterionService } from '../criterion/criterion.service';
import {
  AssessmentSnapshot,
  buildAssessmentSnapshot,
  isReadyForAssessment,
} from './snapshot';

@Injectable()
export class AssessmentSnapshotService {
  constructor(
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
    private readonly testGroups: TestGroupService,
    private readonly criteria: CriterionService,
    @Inject(AI_SERVICE_CONFIG) private readonly aiConfig: AiServiceConfig,
  ) {}

  // Không kiểm quyền: nơi gọi đã kiểm quyền trên bài.
  async take(
    assignment: AssignmentDocument,
    llmReviewAllowed: boolean,
  ): Promise<AssessmentSnapshot> {
    const assignmentId = String(assignment._id);
    const [course, starter, testGroups, criteria] = await Promise.all([
      this.courseModel.findById(assignment.courseId).exec(),
      assignment.currentStarterId
        ? this.fileModel.findById(assignment.currentStarterId).exec()
        : null,
      this.testGroups.allGroups(assignmentId),
      this.criteria.listForSnapshot(assignmentId),
    ]);
    const courseOutcomes = course?.outcomes ?? [];
    if (
      !isReadyForAssessment({
        assignment,
        testGroups,
        criteria,
        courseOutcomes,
      })
    ) {
      throw apiError(
        'assessment_not_ready',
        'Bài tập lớn chưa cấu hình xong phần đánh giá',
      );
    }
    return buildAssessmentSnapshot({
      assignment,
      starter,
      testGroups,
      criteria,
      maxCodeLines: this.aiConfig.chatMaxCodeLines,
      llmReviewAllowed,
    });
  }
}
