import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import { FaqContent, FaqContentSchema } from './faqEntry.schema';
import { ANSWER_STATUSES, AnswerStatus } from './message.schema';

export const ESCALATION_REASONS = [
  'not_in_spec',
  'low_confidence',
  'student_flagged',
] as const;
export type EscalationReason = (typeof ESCALATION_REASONS)[number];

export const ESCALATION_STATUSES = ['open', 'answered', 'closed'] as const;
export type EscalationStatus = (typeof ESCALATION_STATUSES)[number];

export type EscalationDocument = Escalation & Document;

// Collection `escalations`: câu trả lời của bot mà sinh viên chuyển cho giảng viên.
// Không giữ `userId`; người hỏi tìm qua `sessionId` lúc giải quyết (spec mục 10).
// `askerRef` chỉ dùng để xoá theo yêu cầu của người hỏi, không vào view, log hay response.
@Schema({ timestamps: true })
export class Escalation {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Assignment',
    required: true,
  })
  assignmentId: string;

  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
  })
  messageId: string;

  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChatSession',
    required: true,
  })
  sessionId: string;

  // `toUserRef` của người hỏi: phiên có thể đã bị xoá trước.
  @Prop()
  askerRef?: string;

  @Prop({ required: true })
  question: string;

  @Prop({ required: true })
  botAnswer: string;

  @Prop({ required: true, enum: ANSWER_STATUSES })
  botStatus: AnswerStatus;

  @Prop({ required: true, enum: ESCALATION_REASONS })
  reason: EscalationReason;

  @Prop({ enum: ESCALATION_STATUSES, default: 'open' })
  status: EscalationStatus;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User' })
  answeredBy?: string;

  @Prop({ type: FaqContentSchema })
  resolution?: FaqContent;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'FaqEntry' })
  faqEntryId?: string;

  @Prop()
  resolutionNote?: string;

  @Prop()
  resolvedAt?: Date;

  // Lúc mọi bước sau khi giải quyết (FAQ, thông báo) đã xong.
  @Prop()
  settledAt?: Date;
}

export const EscalationSchema = SchemaFactory.createForClass(Escalation);
EscalationSchema.index({ messageId: 1 }, { unique: true });
EscalationSchema.index({ assignmentId: 1, status: 1, createdAt: -1 });
EscalationSchema.index({ sessionId: 1 });
EscalationSchema.index({ askerRef: 1 });
