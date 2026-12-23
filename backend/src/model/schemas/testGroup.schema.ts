import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export const TEST_GROUP_VISIBILITIES = ['public', 'hidden'] as const;
export const TEST_GROUP_KINDS = ['io', 'driver'] as const;
export const TEST_GROUP_COMPARES = ['exact', 'trim'] as const;

export type TestGroupVisibility = (typeof TEST_GROUP_VISIBILITIES)[number];
export type TestGroupKind = (typeof TEST_GROUP_KINDS)[number];
export type TestGroupCompare = (typeof TEST_GROUP_COMPARES)[number];

// Nhóm test của một bài tập lớn; file zip nằm ở GridFS (bucket documents).
@Schema({ timestamps: true, collection: 'testgroups' })
export class TestGroup extends Document {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    required: true,
    ref: 'Assignment',
  })
  assignmentId: string;

  @Prop({ required: true })
  name: string;

  @Prop({ enum: TEST_GROUP_VISIBILITIES, default: 'public' })
  visibility: TestGroupVisibility;

  @Prop({ required: true, enum: TEST_GROUP_KINDS })
  kind: TestGroupKind;

  // null = dùng lệnh biên dịch của bài.
  @Prop({ type: String, default: null })
  compileCommand: string | null;

  @Prop({ required: true, enum: TEST_GROUP_COMPARES })
  compare: TestGroupCompare;

  @Prop({ required: true })
  storageId: string;

  @Prop({ required: true })
  filename: string;

  @Prop({ required: true })
  size: number;

  @Prop({ required: true })
  sha256: string;

  @Prop({ type: [String], default: [] })
  caseNames: string[];

  // Tổng byte giải nén khai báo, để kiểm trần của cả bài (C6).
  @Prop({ type: Number, required: true })
  uncompressedSize: number;

  @Prop({ type: mongoose.Schema.Types.ObjectId, required: true, ref: 'User' })
  createdBy: string;
}

export const TestGroupSchema = SchemaFactory.createForClass(TestGroup);
TestGroupSchema.index({ assignmentId: 1, createdAt: 1 });
