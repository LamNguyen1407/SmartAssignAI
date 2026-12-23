import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export const EVIDENCE_TYPES = ['tests', 'static', 'review'] as const;
export const STATIC_RULE_KINDS = [
  'sanitizer_clean',
  'cppcheck_no_errors',
  'max_cyclomatic',
] as const;
export const REVIEW_LEVEL_COUNT = 4;
export const MAX_CRITERIA_PER_ASSIGNMENT = 50;
export const MAX_CRITERION_CODE_LENGTH = 20;

export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

// Tiêu chí chấm của một bài tập lớn. `minimize: false`: tiêu chí `review` có `config` là `{}`,
// mặc định Mongoose bỏ object rỗng khi lưu.
@Schema({ timestamps: true, collection: 'criteria', minimize: false })
export class Criterion extends Document {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    required: true,
    ref: 'Assignment',
  })
  assignmentId: string;

  @Prop({ required: true })
  code: string;

  @Prop({ required: true })
  title: string;

  @Prop({ default: '' })
  description: string;

  @Prop({ type: String, required: true, enum: EVIDENCE_TYPES })
  evidence: EvidenceType;

  @Prop({ type: [String], default: [] })
  levels: string[];

  // Mã chuẩn đầu ra của đề (`Assignment.outcomes[].code`).
  @Prop({ type: [String], default: [] })
  outcomeCodes: string[];

  // Hình dạng theo `evidence`, kiểm ở validateCriterionShape trước khi ghi.
  @Prop({ type: mongoose.Schema.Types.Mixed, required: true })
  config: Record<string, unknown>;

  @Prop({ type: [String], default: [] })
  specSections: string[];

  @Prop({ type: Number, default: 1 })
  weight: number;

  @Prop({ type: Number, default: 0.5, min: 0, max: 1 })
  threshold: number;

  // Tăng 1 mỗi lần sửa; người sửa gửi lại số đang thấy (D52).
  @Prop({ type: Number, default: 0 })
  revision: number;
}

export const CriterionSchema = SchemaFactory.createForClass(Criterion);
CriterionSchema.index({ assignmentId: 1, code: 1 }, { unique: true });
