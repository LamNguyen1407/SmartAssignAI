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
import { User, UserSchema } from 'src/model/schemas/user.schema';
import { AiModule } from '../ai/ai.module';
import { StorageModule } from '../storage/storage.module';
import { AssignmentAccess, AssignmentManageGuard } from './assignment-access';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Assignment.name, schema: AssignmentSchema },
      { name: Course.name, schema: CourseSchema },
      { name: User.name, schema: UserSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
    ]),
    AiModule,
    StorageModule,
  ],
  controllers: [AssignmentController],
  providers: [AssignmentService, AssignmentAccess, AssignmentManageGuard],
  // M1f import AssignmentModule để có AssignmentAccess và AiClientService.
  exports: [AssignmentAccess, AiModule],
})
export class AssignmentModule {}
