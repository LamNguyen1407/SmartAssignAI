import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export const ASSIGNMENT_STATUSES = ['draft', 'open', 'archived'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export type AssignmentDocument = Assignment & Document;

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

  @Prop({ enum: ASSIGNMENT_STATUSES, default: 'draft' })
  status: AssignmentStatus;

  // Bộ đếm cấp số phiên bản đề, tăng nguyên tử bằng $inc.
  @Prop({ type: Number, default: 0, min: 0 })
  specVersionSeq: number;

  // Bộ đếm cấp số mục FAQ (M3), tăng nguyên tử bằng $inc.
  @Prop({ type: Number, default: 0, min: 0 })
  faqSeq: number;
}

export const AssignmentSchema = SchemaFactory.createForClass(Assignment);
AssignmentSchema.index(
  { courseId: 1, semester: 1, index: 1 },
  { unique: true },
);
