import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose from 'mongoose';

export const IMPROVEMENT_DRAFT_STATUSES = ['ai_draft', 'edited'] as const;
export type ImprovementDraftStatus =
  (typeof IMPROVEMENT_DRAFT_STATUSES)[number];

@Schema({ _id: false })
export class ImprovementDraftSource {
  @Prop({ required: true }) rows: number;
  @Prop({ required: true }) generatedAt: Date;
}

// Nháp gợi ý cải tiến đề do AI viết từ số liệu tổng hợp. `aiText` không bao giờ bị ghi đè: bản của
// giảng viên nằm ở `editedText` (spec mục 11.4, 11.5).
@Schema({ timestamps: true, collection: 'improvementdrafts' })
export class ImprovementDraft {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Assignment',
    required: true,
  })
  assignmentId: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  createdBy: string;

  @Prop({ required: true })
  aiText: string;

  @Prop({ type: String, default: null })
  editedText: string | null;

  @Prop({ enum: IMPROVEMENT_DRAFT_STATUSES, default: 'ai_draft' })
  status: ImprovementDraftStatus;

  @Prop({ required: true })
  model: string;

  @Prop({ required: true })
  promptVersion: string;

  @Prop({ type: String, default: null })
  traceId: string | null;

  @Prop({
    type: SchemaFactory.createForClass(ImprovementDraftSource),
    required: true,
  })
  sourceSnapshot: ImprovementDraftSource;

  // `timestamps` ghi hai field này.
  createdAt: Date;
  updatedAt: Date;
}

export const ImprovementDraftSchema =
  SchemaFactory.createForClass(ImprovementDraft);
ImprovementDraftSchema.index({ assignmentId: 1, createdAt: -1 });
