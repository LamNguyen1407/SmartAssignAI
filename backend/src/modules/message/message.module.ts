import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import {
  Escalation,
  EscalationSchema,
} from 'src/model/schemas/escalation.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import { AiModule } from '../ai/ai.module';
import { MessageActionsService } from './message-actions.service';
import { MessageController } from './message.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Message.name, schema: MessageSchema },
      { name: ChatSession.name, schema: ChatSessionSchema },
      { name: Escalation.name, schema: EscalationSchema },
    ]),
    AiModule,
  ],
  controllers: [MessageController],
  providers: [MessageActionsService],
})
export class MessageModule {}
