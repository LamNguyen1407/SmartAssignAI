import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import { MessageType } from '../../interface/type';

export type MessageDocument = Message & Document;

// Sáu trạng thái câu trả lời của hợp đồng K6.
export const ANSWER_STATUSES = [
  'answered',
  'general',
  'not_in_spec',
  'declined_code',
  'out_of_scope',
  'low_confidence',
] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

@Schema({ _id: false })
export class Citation {
  @Prop({ type: mongoose.Schema.Types.ObjectId, required: true })
  documentId: string;
  @Prop({ required: true }) version: number;
  @Prop({ required: true }) ref: string;
  @Prop({ type: Number, default: null }) page: number | null;
  @Prop({ type: String, default: '' }) section: string;
  @Prop({ type: String, default: null }) sectionNo: string | null;
  @Prop({ type: String, default: '' }) quote: string;
  @Prop({ required: true, enum: ['spec', 'faq'] }) kind: string;
}

@Schema({ _id: false })
export class AnswerChecks {
  @Prop({ default: 0 }) citationsDropped: number;
  @Prop({ default: 0 }) codeBlocksReplaced: number;
  // Không default: tin trước M2 giữ nguyên (K12).
  @Prop() codeBlocksReviewed?: number;
  // Không default: tin trước M3 giữ nguyên (K20).
  @Prop() faqUnits?: number;
  @Prop() faqUnitsOmitted?: number;
}

export const FEEDBACK_RATINGS = ['correct', 'wrong'] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

// Đánh dấu của chủ phiên. `reason` không bao giờ rời MongoDB (K19).
@Schema({ _id: false })
export class MessageFeedback {
  @Prop({ required: true, enum: FEEDBACK_RATINGS }) rating: FeedbackRating;
  @Prop({ type: String, default: null }) reason: string | null;
  @Prop({ required: true }) updatedAt: Date;
}

@Schema({ timestamps: true })
export class Message {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChatSession',
    required: true,
  })
  sessionId: string;

  @Prop({ required: true, enum: ['user', 'assistant', 'system'] })
  type: MessageType;

  @Prop({ required: true })
  content: string;

  @Prop({ default: '' })
  contextContent: string;

  @Prop({ default: '' })
  summary: string;

  // Các field dưới đây (v2) đều tuỳ chọn: tin cũ vẫn hợp lệ.
  @Prop({ enum: ANSWER_STATUSES })
  status?: AnswerStatus;

  @Prop({ type: [SchemaFactory.createForClass(Citation)], default: undefined })
  citations?: Citation[];

  @Prop()
  mode?: string;

  @Prop()
  traceId?: string;

  @Prop({ type: mongoose.Schema.Types.Mixed })
  usage?: Record<string, unknown>;

  @Prop({ type: SchemaFactory.createForClass(AnswerChecks) })
  checks?: AnswerChecks;

  @Prop({ type: SchemaFactory.createForClass(MessageFeedback) })
  feedback?: MessageFeedback;
}

export const MessageSchema = SchemaFactory.createForClass(Message);
// Lịch sử gửi ai và get-messages đều lọc theo phiên, sort {createdAt: -1, _id: -1}.
MessageSchema.index({ sessionId: 1, createdAt: -1, _id: -1 });
