import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import { Course, CourseSchema } from 'src/model/schemas/course.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import { FaqEntry, FaqEntrySchema } from 'src/model/schemas/faqEntry.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { MeModule } from '../me/me.module';
import { NotificationModule } from '../notification/notification.module';
import { FaqController } from './faq.controller';
import { FaqService } from './faq.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FaqEntry.name, schema: FaqEntrySchema },
      { name: Assignment.name, schema: AssignmentSchema },
      { name: Course.name, schema: CourseSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
    ]),
    // AssignmentModule export AssignmentAccess và AiModule.
    AssignmentModule,
    MeModule,
    NotificationModule,
  ],
  controllers: [FaqController],
  providers: [FaqService],
  exports: [FaqService],
})
export class FaqModule {}
