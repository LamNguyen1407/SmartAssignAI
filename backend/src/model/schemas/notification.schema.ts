import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export const NOTIFICATION_KINDS = [
  'escalation_resolved',
  'spec_updated',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type NotificationDocument = Notification & Document;

// Collection `notifications`: thông báo trong ứng dụng. `subjectId` là id của việc được
// báo (câu chuyển, phiên bản đề), nên một việc chỉ báo một lần cho mỗi người.
@Schema({ timestamps: true })
export class Notification {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  userId: string;

  @Prop({ required: true, enum: NOTIFICATION_KINDS })
  kind: NotificationKind;

  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Assignment',
    required: true,
  })
  assignmentId: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, required: true })
  subjectId: string;

  @Prop({ type: mongoose.Schema.Types.Mixed })
  payload: Record<string, unknown>;

  @Prop()
  readAt?: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);
NotificationSchema.index(
  { userId: 1, kind: 1, subjectId: 1 },
  { unique: true },
);
NotificationSchema.index({ userId: 1, createdAt: -1 });
// Rút tóm tắt đổi đề khỏi các thông báo của phiên bản đó.
NotificationSchema.index({ subjectId: 1 });
// Tìm các thông báo đang chép một mục FAQ khi mục đó bị sửa hoặc rút.
NotificationSchema.index({ 'payload.faq.id': 1 }, { sparse: true });
