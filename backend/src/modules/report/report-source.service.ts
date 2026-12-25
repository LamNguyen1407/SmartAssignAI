import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Assessment } from 'src/model/schemas/assessment.schema';
import {
  AssignmentDocument,
  DEFAULT_OUTCOME_THRESHOLD,
} from 'src/model/schemas/assignment.schema';
import { Course, CourseDocument } from 'src/model/schemas/course.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import { outlineTitles } from './report-math';
import { OutcomeReportInput, ReportAssessment } from './report.types';

// Đọc dữ liệu chấm của cả lớp cho các báo cáo; chỗ duy nhất của module biết tên field của M5.
@Injectable()
export class ReportSourceService {
  constructor(
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(Criterion.name)
    private readonly criterionModel: Model<Criterion>,
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<Submission>,
    @InjectModel(Assessment.name)
    private readonly assessmentModel: Model<Assessment>,
    @InjectModel(DocumentFile.name)
    private readonly documentModel: Model<DocumentFile>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
  ) {}

  // Giảng viên và admin trong số người hỏi: họ hỏi thử, không phải sinh viên của nhóm (P51).
  async loadStaff(userIds: string[]): Promise<Set<string>> {
    const staff = await this.userModel
      .find({
        _id: { $in: [...new Set(userIds)] },
        role: { $in: [Role.LECTURE, Role.ADMIN] },
      })
      .select('_id')
      .lean()
      .exec();
    return new Set(staff.map(({ _id }) => String(_id)));
  }

  // Luôn `select`: bản chụp, bằng chứng và các lần công bố của cả lớp có thể tới hàng chục MB.
  async loadOutcomeInput(
    assignment: AssignmentDocument,
    statuses: ReportAssessment['status'][],
    now: Date,
  ): Promise<OutcomeReportInput> {
    const assignmentId = String(assignment._id);
    const [course, criteria, submissions] = await Promise.all([
      this.courseModel.findById(assignment.courseId).lean().exec(),
      this.criterionModel
        .find({ assignmentId })
        .sort({ code: 1 })
        .lean()
        .exec(),
      this.submissionModel
        .find({ assignmentId, mode: 'assessment' })
        .select('source studentRef createdAt')
        .lean<
          (Pick<Submission, '_id' | 'source' | 'studentRef'> & {
            createdAt: Date;
          })[]
        >()
        .exec(),
    ]);
    const assessments = await this.assessmentModel
      .find({ submissionId: { $in: submissions.map((s) => s._id) } })
      .select('submissionId status criteria outcomes')
      .lean()
      .exec();
    const bySubmission = new Map(
      assessments.map((a) => [String(a.submissionId), a]),
    );
    return {
      assignmentId,
      now,
      statuses,
      outcomeThreshold:
        assignment.outcomeThreshold ?? DEFAULT_OUTCOME_THRESHOLD,
      outcomes: assignment.outcomes.map(
        ({ code, description, courseOutcomeCodes }) => ({
          code,
          description,
          courseOutcomeCodes,
        }),
      ),
      courseOutcomes: course?.outcomes ?? [],
      criteria,
      submissions: submissions.map((s) => ({
        id: String(s._id),
        source: s.source,
        studentRef: s.studentRef,
        createdAt: s.createdAt,
        assessment: bySubmission.get(String(s._id)) ?? null,
      })),
    };
  }

  // Tiêu đề mục theo dàn ý của đề hiện hành; bài chưa có đề thì rỗng.
  async loadTitles(
    assignment: AssignmentDocument,
  ): Promise<Map<string, string>> {
    const spec = assignment.currentSpecId
      ? await this.documentModel
          .findById(assignment.currentSpecId)
          .select('ingestSummary.outline')
          .lean()
          .exec()
      : null;
    return outlineTitles(spec?.ingestSummary?.outline ?? []);
  }
}
