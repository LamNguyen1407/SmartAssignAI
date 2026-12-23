import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';

export type SelfCheckQuotaDocument = SelfCheckQuota & Document;

// Số lượt tự kiểm tra của một sinh viên trong một ngày giờ Việt Nam (C11).
@Schema({ collection: 'selfcheckquotas' })
export class SelfCheckQuota {
  @Prop({ type: mongoose.Schema.Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  day: string;

  @Prop({ default: 0 })
  count: number;

  @Prop()
  createdAt: Date;
}

export const SelfCheckQuotaSchema =
  SchemaFactory.createForClass(SelfCheckQuota);
SelfCheckQuotaSchema.index({ userId: 1, day: 1 }, { unique: true });
SelfCheckQuotaSchema.index({ createdAt: 1 }, { expireAfterSeconds: 259200 });
