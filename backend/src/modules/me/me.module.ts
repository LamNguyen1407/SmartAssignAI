import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Assessment,
  AssessmentSchema,
} from 'src/model/schemas/assessment.schema';
import { ChatQuota, ChatQuotaSchema } from 'src/model/schemas/chatQuota.schema';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import {
  Escalation,
  EscalationSchema,
} from 'src/model/schemas/escalation.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import {
  Notification,
  NotificationSchema,
} from 'src/model/schemas/notification.schema';
import {
  PendingErasure,
  PendingErasureSchema,
} from 'src/model/schemas/pendingErasure.schema';
import {
  RefreshToken,
  RefreshTokenSchema,
} from 'src/model/schemas/refreshToken.schema';
import {
  ResetToken,
  ResetTokenSchema,
} from 'src/model/schemas/resetToken.schema';
import {
  SelfCheckQuota,
  SelfCheckQuotaSchema,
} from 'src/model/schemas/selfCheckQuota.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { User, UserSchema } from 'src/model/schemas/user.schema';
import { AiModule } from '../ai/ai.module';
import { StorageModule } from '../storage/storage.module';
import { AccountService } from './account.service';
import { AiErasureService } from './ai-erasure.service';
import { ConsentService } from './consent.service';
import { LlmConsentGuard } from './llm-consent.guard';
import { MeController } from './me.controller';
import { MeDataController } from './me-data.controller';
import { UserDataService } from './user-data.service';

@Module({
  imports: [
    AiModule,
    StorageModule,
    MongooseModule.forFeature([
      { name: Assessment.name, schema: AssessmentSchema },
      { name: ChatQuota.name, schema: ChatQuotaSchema },
      { name: ChatSession.name, schema: ChatSessionSchema },
      { name: Escalation.name, schema: EscalationSchema },
      { name: Message.name, schema: MessageSchema },
      { name: Notification.name, schema: NotificationSchema },
      { name: PendingErasure.name, schema: PendingErasureSchema },
      { name: RefreshToken.name, schema: RefreshTokenSchema },
      { name: ResetToken.name, schema: ResetTokenSchema },
      { name: SelfCheckQuota.name, schema: SelfCheckQuotaSchema },
      { name: Submission.name, schema: SubmissionSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [MeController, MeDataController],
  providers: [
    AccountService,
    AiErasureService,
    ConsentService,
    LlmConsentGuard,
    UserDataService,
  ],
  exports: [AccountService, AiErasureService, ConsentService, LlmConsentGuard],
})
export class MeModule {}
