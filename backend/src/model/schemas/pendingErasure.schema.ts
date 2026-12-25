import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

// Dấu "còn phải xoá job chấm của bài này ở ai-api". Không giữ gì của người đã xoá dữ liệu.
@Schema({ collection: 'pendingerasures', versionKey: false })
export class PendingErasure {
  @Prop({ required: true, unique: true })
  submissionId: string;

  @Prop({ required: true })
  createdAt: Date;
}

export const PendingErasureSchema =
  SchemaFactory.createForClass(PendingErasure);
