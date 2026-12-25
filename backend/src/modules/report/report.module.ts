import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Assessment,
  AssessmentSchema,
} from 'src/model/schemas/assessment.schema';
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
import {
  Escalation,
  EscalationSchema,
} from 'src/model/schemas/escalation.schema';
import {
  ImprovementDraft,
  ImprovementDraftSchema,
} from 'src/model/schemas/improvementDraft.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { User, UserSchema } from 'src/model/schemas/user.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { MeModule } from '../me/me.module';
import { ImprovementDraftController } from './improvement-draft.controller';
import { ImprovementDraftService } from './improvement-draft.service';
import { ReportSourceService } from './report-source.service';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ChatSession.name, schema: ChatSessionSchema },
      { name: Message.name, schema: MessageSchema },
      { name: Escalation.name, schema: EscalationSchema },
      { name: Course.name, schema: CourseSchema },
      { name: Criterion.name, schema: CriterionSchema },
      { name: Submission.name, schema: SubmissionSchema },
      { name: Assessment.name, schema: AssessmentSchema },
      { name: DocumentFile.name, schema: DocumentFileSchema },
      { name: ImprovementDraft.name, schema: ImprovementDraftSchema },
      { name: User.name, schema: UserSchema },
    ]),
    // Export AssignmentAccess và AiModule.
    AssignmentModule,
    MeModule,
  ],
  controllers: [ReportController, ImprovementDraftController],
  providers: [ReportService, ReportSourceService, ImprovementDraftService],
})
export class ReportModule {}
