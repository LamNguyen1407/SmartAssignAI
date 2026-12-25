import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { Assessment } from 'src/model/schemas/assessment.schema';
import {
  Assignment,
  AssignmentDocument,
} from 'src/model/schemas/assignment.schema';
import { Course, CourseDocument } from 'src/model/schemas/course.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { OutcomeJobResult } from '../ai/ai-contract';
import { AssignmentAccess, AuthUser } from '../assignment/assignment-access';
import { AssessmentView, toAssessmentView } from './assessment-view';

const MONGO_DUPLICATE_KEY = 11000;
// Danh sách không cần bằng chứng từng case.
const LIST_FIELDS = 'submissionId status outcomes evidence.summary';

@Injectable()
export class AssessmentService {
  constructor(
    @InjectModel(Assessment.name)
    private readonly assessmentModel: Model<Assessment>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<Submission>,
    private readonly access: AssignmentAccess,
  ) {}

  // Đúng một bản cho mỗi bài nộp dù gọi mấy lần; bản đã có (có thể đã sửa) giữ nguyên.
  async ensureFromJob(
    submission: Submission,
    result: OutcomeJobResult,
  ): Promise<void> {
    const descriptions = await this.outcomeDescriptions(submission, result);
    try {
      await this.assessmentModel
        .updateOne(
          { submissionId: String(submission._id) },
          {
            $setOnInsert: {
              assignmentId: String(submission.assignmentId),
              source: submission.source,
              studentRef: submission.studentRef,
              status: 'draft',
              revision: 0,
              criteria: result.criteria.map((criterion) => ({
                ...criterion,
                lecturerScore: null,
                lecturerLevel: null,
                lecturerComment: null,
                aiCommentFlag: null,
              })),
              outcomeDefs: result.outcomeDefs,
              outcomes: result.outcomes.map(
                ({ level, code, attainment, met }) => ({
                  level,
                  code,
                  description: descriptions[level].get(code) ?? '',
                  attainment,
                  met,
                }),
              ),
              outcomeThreshold: result.outcomeThreshold,
              suggestions: result.suggestions.map((aiText) => ({
                aiText,
                lecturerText: null,
                hidden: false,
              })),
              evidence: {
                summary: result.summary,
                rules: result.rules,
                compile: result.compile,
                tests: result.tests,
                static: result.static,
              },
              review: result.review,
              snapshotHash: submission.snapshotHash,
              lastEditedBy: null,
              lastEditedAt: null,
              reviewedBy: null,
              reviewedAt: null,
              releasedBy: null,
              releasedAt: null,
              releases: [],
            },
          },
          { upsert: true },
        )
        .exec();
    } catch (error) {
      // Lần đọc chạy song song đã chèn trước.
      if (error.code !== MONGO_DUPLICATE_KEY) throw error;
    }
    // Bài bị xoá trong lúc chờ kết quả: bỏ luôn bản đánh giá vừa ghi.
    if (!(await this.submissionModel.exists({ _id: submission._id }).exec())) {
      await this.deleteBySubmission(String(submission._id));
    }
  }

  async deleteBySubmission(submissionId: string): Promise<void> {
    await this.assessmentModel.deleteMany({ submissionId }).exec();
  }

  // Id sai dạng, không có, hoặc bài không do người gọi quản lý: cùng một 404, để không dò được id.
  async findForManager(user: AuthUser, id: string): Promise<Assessment> {
    const doc = isObjectIdOrHexString(id)
      ? await this.assessmentModel.findById(id).exec()
      : null;
    const assignment =
      doc && (await this.assignmentModel.findById(doc.assignmentId).exec());
    if (!assignment || !this.access.canManage(user, assignment)) {
      throw new NotFoundException('Assessment not found');
    }
    return doc;
  }

  async get(user: AuthUser, id: string): Promise<AssessmentView> {
    return this.view(await this.findForManager(user, id));
  }

  // Không kiểm quyền: nơi gọi đã qua findForManager.
  async view(doc: Assessment): Promise<AssessmentView> {
    const submission = await this.submissionModel
      .findById(doc.submissionId)
      .select('studentLabel files')
      .exec();
    // Sinh viên vừa xoá dữ liệu của mình.
    if (!submission) throw new NotFoundException('Assessment not found');
    return toAssessmentView(doc, submission);
  }

  async findBySubmission(submissionId: string): Promise<Assessment | null> {
    return this.assessmentModel.findOne({ submissionId }).exec();
  }

  // Theo id bài nộp; bản trả về chỉ có các field danh sách cần.
  async mapForList(submissionIds: string[]): Promise<Map<string, Assessment>> {
    const docs = await this.assessmentModel
      .find({ submissionId: { $in: submissionIds } })
      .select(LIST_FIELDS)
      .exec();
    return new Map(docs.map((doc) => [String(doc.submissionId), doc]));
  }

  // Kết quả job chỉ có mã; mô tả chuẩn đầu ra môn lấy theo môn học tại lúc tạo.
  private async outcomeDescriptions(
    submission: Submission,
    result: OutcomeJobResult,
  ): Promise<Record<'assignment' | 'course', Map<string, string>>> {
    const assignment = await this.assignmentModel
      .findById(submission.assignmentId)
      .exec();
    const course =
      assignment &&
      (await this.courseModel.findById(assignment.courseId).exec());
    const byCode = (items: { code: string; description: string }[]) =>
      new Map(items.map(({ code, description }) => [code, description]));
    return {
      assignment: byCode(result.outcomeDefs),
      course: byCode(course?.outcomes ?? []),
    };
  }
}
