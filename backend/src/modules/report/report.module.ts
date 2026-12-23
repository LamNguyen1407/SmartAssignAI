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
import { AssignmentModule } from '../assignment/assignment.module';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ChatSession.name, schema: ChatSessionSchema },
      { name: Message.name, schema: MessageSchema },
      { name: Escalation.name, schema: EscalationSchema },
    ]),
    AssignmentModule,
  ],
  controllers: [ReportController],
  providers: [ReportService],
})
export class ReportModule {}
