import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';

export type ChatQuotaDocument = ChatQuota & Document;

// Số câu đã hỏi của một người trong một ngày giờ Việt Nam (K14).
@Schema({ collection: 'chatquotas' })
export class ChatQuota {
  @Prop({ type: mongoose.Schema.Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  day: string;

  @Prop({ default: 0 })
  count: number;

  @Prop()
  createdAt: Date;
}

export const ChatQuotaSchema = SchemaFactory.createForClass(ChatQuota);
ChatQuotaSchema.index({ userId: 1, day: 1 }, { unique: true });
ChatQuotaSchema.index({ createdAt: 1 }, { expireAfterSeconds: 259200 });
