import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import { INGEST_STATUSES, IngestError, IngestStatus } from './document.schema';

export const FAQ_STATUSES = ['published', 'retired'] as const;
export type FaqStatus = (typeof FAQ_STATUSES)[number];

export type FaqEntryDocument = FaqEntry & Document;

// Nội dung giảng viên đã gửi, giữ lại để bước sau tạo mục FAQ khi tiến trình chết giữa chừng.
@Schema({ _id: false })
export class FaqContent {
  @Prop({ required: true }) question: string;
  @Prop({ required: true }) answer: string;
  @Prop({ required: true, type: Number, min: 1 }) appliesFromVersion: number;
}
export const FaqContentSchema = SchemaFactory.createForClass(FaqContent);

// Collection `faqentries`. Mục FAQ bất biến: sửa là rút mục cũ rồi tạo mục mới, `_id`
// là `documentId` ở ai-api. Các field tuỳ chọn không có mặc định để `$exists` đúng.
@Schema({ timestamps: true })
export class FaqEntry {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Assignment',
    required: true,
  })
  assignmentId: string;

  @Prop({ required: true, type: Number, min: 1 })
  seq: number;

  @Prop({ required: true })
  question: string;

  @Prop({ required: true })
  answer: string;

  @Prop({ required: true, type: Number, min: 1 })
  appliesFromVersion: number;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  authorId: string;

  @Prop({ enum: FAQ_STATUSES, default: 'published' })
  status: FaqStatus;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'FaqEntry' })
  revisionOf?: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Escalation' })
  sourceEscalationId?: string;

  // Khoá trình duyệt gửi kèm lúc tạo, để gửi lại không sinh mục thứ hai.
  @Prop()
  clientKey?: string;

  @Prop()
  ingestJobId?: string;

  @Prop({ enum: INGEST_STATUSES, default: 'queued' })
  ingestStatus: IngestStatus;

  @Prop({ type: SchemaFactory.createForClass(IngestError) })
  ingestError?: IngestError | null;

  @Prop()
  retiredAt?: Date;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User' })
  retiredBy?: string;

  // Lúc ai-api xác nhận đã gỡ mục khỏi kho.
  @Prop()
  removedAt?: Date;

  @Prop({ type: FaqContentSchema })
  replacement?: FaqContent;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'FaqEntry' })
  replacedBy?: string;
}

export const FaqEntrySchema = SchemaFactory.createForClass(FaqEntry);
FaqEntrySchema.index({ assignmentId: 1, seq: 1 }, { unique: true });
FaqEntrySchema.index({ assignmentId: 1, status: 1 });
// Một câu chuyển, một lần sửa chỉ sinh một mục, kể cả khi mục đó đã bị rút (C6a).
FaqEntrySchema.index(
  { sourceEscalationId: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceEscalationId: { $exists: true } },
  },
);
FaqEntrySchema.index(
  { revisionOf: 1 },
  {
    unique: true,
    partialFilterExpression: { revisionOf: { $exists: true } },
  },
);
FaqEntrySchema.index(
  { assignmentId: 1, clientKey: 1 },
  {
    unique: true,
    partialFilterExpression: { clientKey: { $type: 'string' } },
  },
);
