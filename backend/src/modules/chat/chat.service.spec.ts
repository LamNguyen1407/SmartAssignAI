import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { getModelToken } from '@nestjs/mongoose';
import { ChatService } from './chat.service';
import { Metadata } from 'src/model/schemas/metadata.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Message } from 'src/model/schemas/message.schema';
import { CacheAnswer } from 'src/model/schemas/cacheAnswer.schema';
import { fakeModel } from '../../../test/helpers/fake-model';

describe('ChatService', () => {
  let service: ChatService;

  beforeEach(async () => {
    // Groq SDK từ chối khởi tạo khi không có key; key giả, không gọi mạng.
    process.env.GROQ_API_KEY = 'test-key';
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: HttpService, useValue: {} },
        ...[Metadata, ChatSession, DocumentFile, Message, CacheAnswer].map(
          (schema) => ({
            provide: getModelToken(schema.name),
            useValue: fakeModel(),
          }),
        ),
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
