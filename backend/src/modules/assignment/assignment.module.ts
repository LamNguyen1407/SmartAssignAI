import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import { Course, CourseSchema } from 'src/model/schemas/course.schema';
import { Criterion, CriterionSchema } from 'src/model/schemas/criterion.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import { User, UserSchema } from 'src/model/schemas/user.schema';
import { AiModule } from '../ai/ai.module';
import { MeModule } from '../me/me.module';
import { NotificationModule } from '../notification/notification.module';
import { StorageModule } from '../storage/storage.module';
import { AssignmentAccess, AssignmentManageGuard } from './assignment-access';
import { AssignmentOutcomesController } from './assignment-outcomes.controller';
import { AssignmentOutcomesService } from './assignment-outcomes.service';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';
import { SpecVersionService, specUploadLimits } from './spec-version.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Assignment.name, schema: AssignmentSchema },
      { name: Course.name, schema: CourseSchema },
      { name: User.name, schema: UserSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
      { name: ChatSession.name, schema: ChatSessionSchema },
      { name: Criterion.name, schema: CriterionSchema },
    ]),
    // FileInterceptor trộn tuỳ chọn của module này (giới hạn kích thước, số file, số field).
    MulterModule.registerAsync({
      imports: [AiModule],
      inject: [AI_SERVICE_CONFIG],
      useFactory: (config: AiServiceConfig) => ({
        limits: specUploadLimits(config),
      }),
    }),
    AiModule,
    MeModule,
    NotificationModule,
    StorageModule,
  ],
  controllers: [AssignmentController, AssignmentOutcomesController],
  providers: [
    AssignmentService,
    AssignmentAccess,
    AssignmentManageGuard,
    SpecVersionService,
    AssignmentOutcomesService,
  ],
  // M1f import AssignmentModule để có AssignmentAccess và AiClientService.
  exports: [AssignmentAccess, AiModule],
})
export class AssignmentModule {}
