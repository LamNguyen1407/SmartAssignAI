import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type CourseDocument = Course & Document;

@Schema({ _id: false })
export class CourseOutcome {
  @Prop({ required: true }) code: string;
  @Prop({ required: true }) description: string;
}

@Schema({ timestamps: true })
export class Course extends Document {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  id: string;

  // Chuẩn đầu ra môn: ghi qua PUT /course/:id/outcomes.
  @Prop({ type: [SchemaFactory.createForClass(CourseOutcome)], default: [] })
  outcomes: CourseOutcome[];

  // Tăng 1 mỗi lần ghi `outcomes`; người sửa gửi lại số đang thấy (D52).
  @Prop({ type: Number, default: 0 })
  outcomesRevision: number;
}

export const CourseSchema = SchemaFactory.createForClass(Course);
