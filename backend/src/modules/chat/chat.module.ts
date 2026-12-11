import { Module } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { HttpModule } from '@nestjs/axios';
import { MongooseModule } from '@nestjs/mongoose';
import { Metadata, MetadataSchema } from 'src/model/schemas/metadata.schema';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from '../../model/schemas/document.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import {
  CacheAnswer,
  CacheAnswerSchema,
} from 'src/model/schemas/cacheAnswer.schema';
import { AssignmentModule } from '../assignment/assignment.module';
import { MeModule } from '../me/me.module';
import { ChatStreamService } from './chat-stream.service';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';

@Module({
  imports: [
    HttpModule,
    AssignmentModule,
    MeModule,
    MongooseModule.forFeature([
      { name: Metadata.name, schema: MetadataSchema },
    ]),
    MongooseModule.forFeature([
      { name: ChatSession.name, schema: ChatSessionSchema },
    ]),
    MongooseModule.forFeature([
      { name: DocumentFile.name, schema: DocumentFileSchema },
    ]),
    MongooseModule.forFeature([{ name: Message.name, schema: MessageSchema }]),
    MongooseModule.forFeature([
      { name: CacheAnswer.name, schema: CacheAnswerSchema },
    ]),
    MongooseModule.forFeature([
      { name: Assignment.name, schema: AssignmentSchema },
    ]),
  ],
  controllers: [ChatController],
  providers: [ChatService, ChatStreamService],
})
export class ChatModule {}
