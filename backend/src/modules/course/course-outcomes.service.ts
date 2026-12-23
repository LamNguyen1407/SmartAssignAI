import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { apiError } from 'src/common/api-error';
import { revisionFilter } from 'src/common/revision-filter';
import { UpdateCourseOutcomesDto } from 'src/model/dtos/course/updateCourseOutcomes.dto';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import {
  Course,
  CourseDocument,
  CourseOutcome,
} from 'src/model/schemas/course.schema';
import { Role } from 'src/model/schemas/user.schema';

export interface CourseOutcomesView {
  id: string;
  name: string;
  outcomes: CourseOutcome[];
  outcomesRevision: number;
}

const editConflict = () =>
  apiError(
    'edit_conflict',
    'Chuẩn đầu ra của môn vừa được người khác sửa, hãy tải lại',
  );

@Injectable()
export class CourseOutcomesService {
  constructor(
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
  ) {}

  async replace(
    user: { userId: string; role: Role },
    courseId: string,
    dto: UpdateCourseOutcomesDto,
  ): Promise<CourseOutcomesView> {
    const course = isObjectIdOrHexString(courseId)
      ? await this.courseModel.findById(courseId).exec()
      : null;
    if (!course) throw new NotFoundException('Course not found');
    // Môn không gắn giảng viên: quyền suy từ bài tập lớn (D12).
    if (
      user.role !== Role.ADMIN &&
      !(await this.assignmentModel
        .exists({ courseId, lecturerIds: user.userId })
        .exec())
    ) {
      throw new ForbiddenException();
    }

    // So trước mọi kiểm tra tham chiếu: người gửi bản cũ phải nhận edit_conflict (D52).
    if (dto.revision !== (course.outcomesRevision ?? 0)) {
      throw editConflict();
    }
    const outcomes = dto.outcomes.map(({ code, description }) => ({
      code,
      description,
    }));
    const kept = new Set(outcomes.map((outcome) => outcome.code));
    if (kept.size !== outcomes.length) {
      throw apiError('duplicate_code', 'Mã chuẩn đầu ra bị trùng');
    }
    const removed = (course.outcomes ?? [])
      .map((outcome) => outcome.code)
      .filter((code) => !kept.has(code));
    await this.assertNotLinked(courseId, removed);

    const updated = await this.courseModel
      .findOneAndUpdate(
        { _id: courseId, outcomesRevision: revisionFilter(dto.revision) },
        { $set: { outcomes }, $inc: { outcomesRevision: 1 } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw editConflict();
    }
    return {
      id: String(updated._id),
      name: updated.name,
      outcomes: updated.outcomes.map(({ code, description }) => ({
        code,
        description,
      })),
      outcomesRevision: updated.outcomesRevision,
    };
  }

  private async assertNotLinked(courseId: string, removed: string[]) {
    if (removed.length === 0) return;
    const assignments = await this.assignmentModel
      .find({ courseId })
      .select('outcomes')
      .exec();
    const linked = new Set(
      assignments.flatMap((assignment) =>
        (assignment.outcomes ?? []).flatMap(
          (outcome) => outcome.courseOutcomeCodes,
        ),
      ),
    );
    const codes = removed.filter((code) => linked.has(code));
    if (codes.length > 0) {
      throw apiError(
        'outcome_in_use',
        `Có bài tập lớn đang nối với chuẩn đầu ra: ${codes.join(', ')}`,
        { codes },
      );
    }
  }
}
