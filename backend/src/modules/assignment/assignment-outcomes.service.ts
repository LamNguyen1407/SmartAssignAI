import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { revisionFilter } from 'src/common/revision-filter';
import { PutAssignmentOutcomesDto } from 'src/model/dtos/assignment/outcome.dto';
import {
  Assignment,
  AssignmentDocument,
  AssignmentOutcome,
  DEFAULT_OUTCOME_THRESHOLD,
} from 'src/model/schemas/assignment.schema';
import { Course, CourseDocument } from 'src/model/schemas/course.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import {
  DocumentFile,
  SuggestedOutcome,
} from 'src/model/schemas/document.schema';

export interface AssignmentOutcomesView {
  assignmentId: string;
  outcomes: AssignmentOutcome[];
  outcomeThreshold: number;
  revision: number;
  suggestedOutcomes: SuggestedOutcome[];
}

@Injectable()
export class AssignmentOutcomesService {
  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(Criterion.name)
    private readonly criterionModel: Model<Criterion>,
    @InjectModel(DocumentFile.name)
    private readonly fileModel: Model<DocumentFile>,
  ) {}

  async get(assignment: AssignmentDocument): Promise<AssignmentOutcomesView> {
    return {
      assignmentId: String(assignment._id),
      outcomes: (assignment.outcomes ?? []).map(copyOutcome),
      outcomeThreshold:
        assignment.outcomeThreshold ?? DEFAULT_OUTCOME_THRESHOLD,
      revision: assignment.outcomesRevision ?? 0,
      suggestedOutcomes: await this.suggestedOutcomes(assignment),
    };
  }

  async put(
    assignment: AssignmentDocument,
    dto: PutAssignmentOutcomesDto,
  ): Promise<AssignmentOutcomesView> {
    // So trước mọi kiểm tra tham chiếu: người gửi bản cũ phải nhận edit_conflict (D52).
    if (dto.revision !== (assignment.outcomesRevision ?? 0)) {
      throw editConflict();
    }
    const outcomes = dto.outcomes.map(copyOutcome);
    const kept = new Set(outcomes.map((outcome) => outcome.code));
    if (kept.size !== outcomes.length) {
      throw apiError('duplicate_code', 'Mã chuẩn đầu ra bị trùng');
    }
    await this.assertCourseOutcomes(assignment, outcomes);
    const removed = (assignment.outcomes ?? [])
      .map((outcome) => outcome.code)
      .filter((code) => !kept.has(code));
    await this.assertNotUsed(assignment, removed);

    const $set: Partial<Assignment> = { outcomes };
    if (dto.outcomeThreshold !== undefined) {
      $set.outcomeThreshold = dto.outcomeThreshold;
    }
    const updated = await this.assignmentModel
      .findOneAndUpdate(
        {
          _id: assignment._id,
          outcomesRevision: revisionFilter(dto.revision),
        },
        { $set, $inc: { outcomesRevision: 1 } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw editConflict();
    }
    return this.get(updated);
  }

  private async assertCourseOutcomes(
    assignment: Assignment,
    outcomes: AssignmentOutcome[],
  ) {
    const course = await this.courseModel.findById(assignment.courseId).exec();
    const known = new Set((course?.outcomes ?? []).map(({ code }) => code));
    const unknown = outcomes
      .flatMap((outcome) => outcome.courseOutcomeCodes)
      .filter((code) => !known.has(code));
    if (unknown.length > 0) {
      throw apiError(
        'unknown_course_outcome',
        `Môn học chưa khai báo chuẩn đầu ra: ${[...new Set(unknown)].join(', ')}`,
      );
    }
  }

  private async assertNotUsed(
    assignment: AssignmentDocument,
    removed: string[],
  ) {
    if (removed.length === 0) return;
    const criteria = await this.criterionModel
      .find({ assignmentId: String(assignment._id) })
      .exec();
    const used = new Set(criteria.flatMap((c) => c.outcomeCodes));
    const codes = removed.filter((code) => used.has(code));
    if (codes.length > 0) {
      throw apiError(
        'outcome_in_use',
        `Có tiêu chí đang dùng chuẩn đầu ra: ${codes.join(', ')}`,
        { codes },
      );
    }
  }

  // Chỉ gợi ý từ phiên bản đề đang áp dụng.
  private async suggestedOutcomes(
    assignment: Assignment,
  ): Promise<SuggestedOutcome[]> {
    if (!assignment.currentSpecId) return [];
    const spec = await this.fileModel.findById(assignment.currentSpecId).exec();
    return (spec?.ingestSummary?.suggestedOutcomes ?? []).map(
      ({ code, description }) => ({ code, description }),
    );
  }
}

const editConflict = () =>
  apiError(
    'edit_conflict',
    'Chuẩn đầu ra của đề vừa được người khác sửa, hãy tải lại',
  );

const copyOutcome = (outcome: AssignmentOutcome): AssignmentOutcome => ({
  code: outcome.code,
  description: outcome.description,
  courseOutcomeCodes: [...outcome.courseOutcomeCodes],
});
