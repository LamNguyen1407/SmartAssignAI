import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export const ASSIGNMENT_STATUSES = ['draft', 'open', 'archived'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

// Ngưỡng đạt của chuẩn đầu ra khi giảng viên chưa đặt.
export const DEFAULT_OUTCOME_THRESHOLD = 0.6;

export type AssignmentDocument = Assignment & Document;

@Schema({ _id: false })
export class AssignmentRules {
  @Prop({ type: [String], default: [] }) allowedIncludes: string[];
  @Prop({ type: [String], default: [] }) bannedPatterns: string[];
}

@Schema({ _id: false })
export class AssignmentOutcome {
  @Prop({ required: true }) code: string;
  @Prop({ required: true }) description: string;
  // Mã trong `Course.outcomes` của môn.
  @Prop({ type: [String], default: [] }) courseOutcomeCodes: string[];
}

// Collection `assignments`. NestJS là nơi duy nhất ghi vào đây (spec luật 3).
@Schema({ timestamps: true })
export class Assignment {
  @Prop({ required: true, type: mongoose.Schema.Types.ObjectId, ref: 'Course' })
  courseId: string;

  @Prop({ required: true })
  semester: string;

  @Prop({ required: true, type: Number, min: 1, validate: Number.isInteger })
  index: number;

  @Prop({ required: true })
  title: string;

  @Prop({
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    default: [],
  })
  lecturerIds: string[];

  @Prop({ type: [String], default: [] })
  protectedIdentifiers: string[];

  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DocumentFile',
    default: null,
  })
  currentSpecId: string | null;

  // Các phiên bản đề đã bấm xoá: không bao giờ thành bản hiện hành nữa. Nằm cùng document với
  // `currentSpecId` để kiểm và ghi là một thao tác nguyên tử; không gỡ dấu, xoá hỏng thì xoá lại.
  @Prop({
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'DocumentFile' }],
    default: [],
  })
  deletingSpecIds: string[];

  // Đề hiện hành lúc bài rời `open`; vắng hoặc null thì không biết. Mở lại trên đúng đề này là
  // sinh viên không thấy gì đổi.
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'DocumentFile' })
  lastOpenSpecId?: string | null;

  @Prop({ enum: ASSIGNMENT_STATUSES, default: 'draft' })
  status: AssignmentStatus;

  // Bộ đếm cấp số phiên bản đề, tăng nguyên tử bằng $inc.
  @Prop({ type: Number, default: 0, min: 0 })
  specVersionSeq: number;

  // Bộ đếm cấp số mục FAQ (M3), tăng nguyên tử bằng $inc.
  @Prop({ type: Number, default: 0, min: 0 })
  faqSeq: number;

  // Cấu hình tự kiểm tra (M4): ghi qua PUT /assignments/:id/check-config.
  @Prop({ type: String, default: null })
  compileCommand: string | null;

  @Prop({ type: [String], default: [] })
  submitFiles: string[];

  @Prop({
    type: SchemaFactory.createForClass(AssignmentRules),
    default: () => ({}),
  })
  rules: AssignmentRules;

  // Tăng 1 mỗi lần ghi cấu hình tự kiểm tra; người sửa gửi lại số đang thấy (C15).
  @Prop({ type: Number, default: 0 })
  checkConfigRevision: number;

  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DocumentFile',
    default: null,
  })
  currentStarterId: string | null;

  // Bộ đếm cấp số phiên bản file khung, tăng nguyên tử bằng $inc.
  @Prop({ type: Number, default: 0, min: 0 })
  starterVersionSeq: number;

  // Chuẩn đầu ra của đề (M5): ghi qua PUT /assignments/:id/outcomes.
  @Prop({
    type: [SchemaFactory.createForClass(AssignmentOutcome)],
    default: [],
  })
  outcomes: AssignmentOutcome[];

  // Tăng 1 mỗi lần ghi khối chuẩn đầu ra; người sửa gửi lại số đang thấy (D52).
  @Prop({ type: Number, default: 0 })
  outcomesRevision: number;

  // Thiếu thì dùng DEFAULT_OUTCOME_THRESHOLD.
  @Prop({ type: Number, min: 0, max: 1 })
  outcomeThreshold?: number;
}

export const AssignmentSchema = SchemaFactory.createForClass(Assignment);
AssignmentSchema.index(
  { courseId: 1, semester: 1, index: 1 },
  { unique: true },
);
