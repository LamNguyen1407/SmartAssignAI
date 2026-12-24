import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import type { VersionDiffResult } from 'src/modules/ai/ai-contract';

export const SPEC_FORMATS = ['pdf', 'docx', 'md', 'txt'] as const;
export const INGEST_STATUSES = [
  'queued',
  'running',
  'ready',
  'failed',
] as const;
export const DOCUMENT_KINDS = ['spec', 'starter', 'other'] as const;

export type SpecFormat = (typeof SPEC_FORMATS)[number];
export type IngestStatus = (typeof INGEST_STATUSES)[number];

@Schema({ _id: false })
export class IngestError {
  @Prop() code: string;
  @Prop() message: string;
}

@Schema({ _id: false })
export class IngestWarning {
  @Prop() code: string;
  @Prop({ type: Number }) count: number | null;
}

@Schema({ _id: false })
export class OutlineItem {
  @Prop() ref: string;
  @Prop({ type: Number, default: null }) page: number | null;
  @Prop({ type: [String], default: [] }) sectionPath: string[];
  @Prop({ type: String, default: null }) sectionNo: string | null;
}

@Schema({ _id: false })
export class SuggestedOutcome {
  @Prop() code: string;
  @Prop() description: string;
}

@Schema({ _id: false })
export class IngestSummary {
  @Prop() unitCount: number;
  @Prop() specTokens: number;
  @Prop() tokenEstimate: string;
  @Prop({ type: [SchemaFactory.createForClass(OutlineItem)], default: [] })
  outline: OutlineItem[];
  @Prop({ type: [String], default: [] })
  suggestedProtectedIdentifiers: string[];
  // Chỉ ra trình duyệt qua GET /assignments/:id/outcomes (D46).
  @Prop({ type: [SchemaFactory.createForClass(SuggestedOutcome)], default: [] })
  suggestedOutcomes: SuggestedOutcome[];
}

// Tóm tắt thay đổi so với bản trước: LLM viết nháp, sinh viên chỉ thấy sau khi giảng viên xác nhận.
@Schema({ _id: false })
export class ChangeSummary {
  @Prop({ required: true }) text: string;
  @Prop({ enum: ['llm', 'lecturer'], required: true })
  source: 'llm' | 'lecturer';
  @Prop({ enum: ['draft', 'confirmed'], required: true })
  status: 'draft' | 'confirmed';
  @Prop() model?: string;
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User' })
  confirmedBy?: string;
  @Prop() confirmedAt?: Date;
}

@Schema({ timestamps: true })
export class DocumentFile extends Document {
  @Prop({ required: true, type: mongoose.Types.ObjectId, ref: 'Course' })
  courseId: string;

  @Prop({ required: true })
  filename: string;

  @Prop({ default: '' })
  url: string; // MinIO / S3 URL

  @Prop({ required: true })
  mimetype: string; // "application/pdf", "text/markdown", ...

  @Prop({ required: true })
  size: number; // bytes

  // Người tải lên.
  @Prop({ type: mongoose.Schema.Types.ObjectId, required: true, ref: 'User' })
  userId: string;

  // Các field dưới đây (v2) đều tuỳ chọn: tài liệu cũ vẫn hợp lệ.
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Assignment' })
  assignmentId?: string;

  @Prop({ enum: DOCUMENT_KINDS })
  kind?: string;

  @Prop({ enum: SPEC_FORMATS })
  format?: SpecFormat;

  @Prop({ type: Number, min: 1 })
  version?: number;

  // Ngôn ngữ của file chính.
  @Prop({ enum: ['vi', 'en'], default: 'vi' })
  language?: string;

  // Id file trong GridFS (bucket documents).
  @Prop()
  storageId?: string;

  @Prop({ enum: INGEST_STATUSES })
  ingestStatus?: IngestStatus;

  @Prop({ type: SchemaFactory.createForClass(IngestError), default: null })
  ingestError?: IngestError | null;

  @Prop({ type: [SchemaFactory.createForClass(IngestWarning)], default: [] })
  ingestWarnings?: IngestWarning[];

  @Prop()
  ingestJobId?: string;

  @Prop({ type: SchemaFactory.createForClass(IngestSummary), default: null })
  ingestSummary?: IngestSummary | null;

  // Bản đang áp dụng lúc tải bản này lên (D6), không phải bản có `version` lớn nhất.
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'DocumentFile' })
  previousDocumentId?: string;

  @Prop({ type: mongoose.Schema.Types.Mixed })
  versionDiff?: VersionDiffResult | null;

  @Prop({ type: SchemaFactory.createForClass(ChangeSummary), default: null })
  changeSummary?: ChangeSummary | null;

  // Lúc bản này thay bản trước mà sinh viên chưa được báo; null khi đã báo xong hoặc không
  // có gì để báo.
  @Prop({ type: Date, default: null })
  noticeDueSince?: Date | null;
}

export const DocumentFileSchema = SchemaFactory.createForClass(DocumentFile);
// Mỗi bài có một dãy phiên bản cho mỗi loại tài liệu; chỉ áp cho tài liệu v2.
DocumentFileSchema.index(
  { assignmentId: 1, kind: 1, version: 1 },
  {
    unique: true,
    partialFilterExpression: { assignmentId: { $exists: true } },
  },
);
