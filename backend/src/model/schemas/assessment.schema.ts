import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import {
  AssessmentResult,
  CriterionResult,
  OutcomeSnapshot,
  ReviewOutcome,
  StaticAnalysis,
} from 'src/modules/ai/ai-contract';
import { OutcomeRow } from 'src/modules/assessment/aggregation';
import { SUBMISSION_SOURCES, SubmissionSource } from './submission.schema';

export const ASSESSMENT_STATUSES = ['draft', 'reviewed', 'released'] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

// Giá trị AI (H2) giữ nguyên, chỗ giảng viên sửa nằm ở các field `lecturer*` bên cạnh.
export interface AssessmentCriterion extends CriterionResult {
  lecturerScore: number | null;
  lecturerLevel: 0 | 1 | 2 | 3 | null;
  lecturerComment: string | null;
  aiCommentFlag: 'wrong' | null;
}

export interface AssessmentSuggestion {
  aiText: string;
  lecturerText: string | null;
  hidden: boolean;
}

export type AssessmentEvidence = Pick<
  AssessmentResult,
  'summary' | 'rules' | 'compile' | 'tests'
> & { static: StaticAnalysis };

const { Mixed, ObjectId } = mongoose.Schema.Types;

// Một lần công bố kèm bản chụp nội dung lúc đó; chỉ thêm, sau này chỉ điền `withdrawn*` (D11).
@Schema({ _id: false, minimize: false })
export class AssessmentRelease {
  @Prop({ required: true }) number: number;
  // `revision` của bản đã duyệt được công bố.
  @Prop({ required: true }) revision: number;
  @Prop({ required: true }) releasedAt: Date;
  @Prop({ type: ObjectId, required: true, ref: 'User' }) releasedBy: string;
  // Người duyệt bản được công bố; null ở các lần công bố trước khi có field này.
  @Prop({ type: ObjectId, default: null, ref: 'User' })
  reviewedBy: string | null;
  @Prop({ type: Date, default: null }) withdrawnAt: Date | null;
  @Prop({ type: ObjectId, default: null, ref: 'User' })
  withdrawnBy: string | null;
  @Prop({ type: [Mixed], default: [] }) criteria: AssessmentCriterion[];
  @Prop({ type: [Mixed], default: [] }) outcomes: OutcomeRow[];
  @Prop({ type: [Mixed], default: [] }) suggestions: AssessmentSuggestion[];
}

// Bản đánh giá của một bài nộp, tạo một lần từ kết quả job rồi giảng viên sửa, duyệt, công bố.
@Schema({ timestamps: true, collection: 'assessments', minimize: false })
export class Assessment extends Document {
  @Prop({ type: ObjectId, required: true, ref: 'Submission', unique: true })
  submissionId: string;

  @Prop({ type: ObjectId, required: true, ref: 'Assignment' })
  assignmentId: string;

  @Prop({ type: String, required: true, enum: SUBMISSION_SOURCES })
  source: SubmissionSource;

  @Prop({ required: true })
  studentRef: string;

  @Prop({ type: String, enum: ASSESSMENT_STATUSES, default: 'draft' })
  status: AssessmentStatus;

  // Tăng 1 mỗi lần ghi; người sửa gửi lại số đang thấy.
  @Prop({ default: 0 })
  revision: number;

  @Prop({ type: [Mixed], default: [] })
  criteria: AssessmentCriterion[];

  @Prop({ type: [Mixed], default: [] })
  outcomeDefs: OutcomeSnapshot[];

  @Prop({ type: [Mixed], default: [] })
  outcomes: OutcomeRow[];

  @Prop({ required: true })
  outcomeThreshold: number;

  @Prop({ type: [Mixed], default: [] })
  suggestions: AssessmentSuggestion[];

  // Có tên case của nhóm ẩn: không bao giờ đưa nguyên khối này cho sinh viên.
  @Prop({ type: Mixed, required: true })
  evidence: AssessmentEvidence;

  @Prop({ type: Mixed, required: true })
  review: ReviewOutcome;

  @Prop({ required: true })
  snapshotHash: string;

  // Lần sửa gần nhất; duyệt, công bố, rút lại không đổi hai field này.
  @Prop({ type: ObjectId, default: null, ref: 'User' })
  lastEditedBy: string | null;

  @Prop({ type: Date, default: null })
  lastEditedAt: Date | null;

  @Prop({ type: ObjectId, default: null, ref: 'User' })
  reviewedBy: string | null;

  @Prop({ type: Date, default: null })
  reviewedAt: Date | null;

  @Prop({ type: ObjectId, default: null, ref: 'User' })
  releasedBy: string | null;

  @Prop({ type: Date, default: null })
  releasedAt: Date | null;

  @Prop({
    type: [SchemaFactory.createForClass(AssessmentRelease)],
    default: [],
  })
  releases: AssessmentRelease[];
}

export const AssessmentSchema = SchemaFactory.createForClass(Assessment);
AssessmentSchema.index({ assignmentId: 1, status: 1 });
