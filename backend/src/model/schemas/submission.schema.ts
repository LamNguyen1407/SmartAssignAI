import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import { AssessmentResult } from 'src/modules/ai/ai-contract';
import { AssessmentSnapshot } from 'src/modules/assessment/snapshot';
import { SelfCheckSnapshot } from 'src/modules/submission/self-check-snapshot';

export const SUBMISSION_MODES = ['self_check', 'assessment'] as const;
export const SUBMISSION_SOURCES = ['student', 'bulk'] as const;
export const SUBMISSION_STATUSES = [
  'queued',
  'running',
  'done',
  'failed',
] as const;

export type SubmissionMode = (typeof SUBMISSION_MODES)[number];
export type SubmissionSource = (typeof SUBMISSION_SOURCES)[number];
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

@Schema({ _id: false })
export class SubmissionFile {
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) size: number;
  @Prop({ required: true }) sha256: string;
  // Id file trong GridFS (bucket documents).
  @Prop({ required: true }) storageId: string;
}

@Schema({ _id: false })
export class SubmissionError {
  @Prop() code: string;
  @Prop() message: string;
}

// Bài nộp của một bài tập lớn, kèm bản chụp cấu hình tại lúc nộp. `minimize: false`: bản chụp đánh giá
// có `config: {}` của tiêu chí `review`, mất nó thì lần gửi lại sai hình.
@Schema({ timestamps: true, collection: 'submissions', minimize: false })
export class Submission extends Document {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    required: true,
    ref: 'Assignment',
  })
  assignmentId: string;

  @Prop({ required: true, enum: SUBMISSION_MODES })
  mode: SubmissionMode;

  @Prop({ enum: SUBMISSION_SOURCES, default: 'student' })
  source: SubmissionSource;

  // Mã gửi cho ai-api thay cho id người nộp (D18).
  @Prop({ required: true })
  studentRef: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, required: true, ref: 'User' })
  uploadedBy: string;

  // Ba field của bài đánh giá (M5). Tên chỉ cho người quản lý bài thấy, không gửi sang ai-api.
  @Prop({ type: String, default: null })
  studentLabel: string | null;

  @Prop({ default: false })
  llmReviewAllowed: boolean;

  // Số dòng đếm từ 1 có danh tính, theo tên file.
  @Prop({ type: mongoose.Schema.Types.Mixed, default: {} })
  redactedLines: Record<string, number[]>;

  @Prop({ type: [SchemaFactory.createForClass(SubmissionFile)], default: [] })
  files: SubmissionFile[];

  @Prop({ type: mongoose.Schema.Types.Mixed, required: true })
  snapshot: SelfCheckSnapshot | AssessmentSnapshot;

  @Prop({ required: true })
  snapshotHash: string;

  @Prop({ required: true })
  contentKey: string;

  // null khi bài hỏng (được nộp lại cùng nội dung) hoặc không chống trùng.
  @Prop({ type: String, default: null })
  dedupeKey: string | null;

  @Prop({ enum: SUBMISSION_STATUSES, default: 'queued' })
  status: SubmissionStatus;

  @Prop({ type: String, default: null })
  stage: string | null;

  @Prop({ type: mongoose.Schema.Types.Mixed, default: null })
  checkResult: AssessmentResult | null;

  @Prop({ type: SchemaFactory.createForClass(SubmissionError), default: null })
  error: SubmissionError | null;

  // null = chưa gửi được cho ai-api, lần đọc sau gửi lại.
  @Prop({ type: String, default: null })
  jobId: string | null;

  // Lần gửi hỏng gần nhất: bài này được gửi lại sau các bài khác. Bản ghi cũ không có.
  @Prop({ type: Date })
  sendFailedAt?: Date;
}

export const SubmissionSchema = SchemaFactory.createForClass(Submission);
SubmissionSchema.index(
  { dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: 'string' } },
  },
);
SubmissionSchema.index({
  assignmentId: 1,
  mode: 1,
  uploadedBy: 1,
  createdAt: -1,
  _id: -1,
});
// Bài đánh giá mới nhất và số bài đã nộp của một sinh viên.
SubmissionSchema.index({
  assignmentId: 1,
  mode: 1,
  source: 1,
  studentRef: 1,
  createdAt: -1,
});
// Bài một người đã nộp ở mọi bài tập lớn, mới trước.
SubmissionSchema.index({
  uploadedBy: 1,
  mode: 1,
  source: 1,
  createdAt: -1,
  _id: -1,
});
