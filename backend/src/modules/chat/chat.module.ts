import { Module } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { ThrottlerModule } from '@nestjs/throttler';
import {
  CHAT_LIMITS_CONFIG,
  resolveChatLimitsConfig,
} from 'src/config/chat-limits';
import { ChatQuota, ChatQuotaSchema } from 'src/model/schemas/chatQuota.schema';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { MeModule } from '../me/me.module';
import { ChatQuotaService, QUOTA_CLOCK } from './chat-quota.service';
import { ChatStreamService } from './chat-stream.service';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';

@Module({
  imports: [
    AssignmentModule,
    MeModule,
    MongooseModule.forFeature([
      { name: ChatSession.name, schema: ChatSessionSchema },
    ]),
    MongooseModule.forFeature([{ name: Message.name, schema: MessageSchema }]),
    MongooseModule.forFeature([
      { name: Assignment.name, schema: AssignmentSchema },
    ]),
    MongooseModule.forFeature([
      { name: ChatQuota.name, schema: ChatQuotaSchema },
    ]),
    ThrottlerModule.forRootAsync({
      useFactory: () => [
        {
          name: 'chat-ip',
          ttl: 60_000,
          limit: resolveChatLimitsConfig().ipLimitPerMinute,
        },
      ],
    }),
  ],
  controllers: [ChatController],
  providers: [
    ChatService,
    ChatStreamService,
    ChatQuotaService,
    {
      provide: CHAT_LIMITS_CONFIG,
      useFactory: () => resolveChatLimitsConfig(),
    },
    { provide: QUOTA_CLOCK, useValue: () => new Date() },
  ],
})
export class ChatModule {}
