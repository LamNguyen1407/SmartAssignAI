import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ChatService } from './chat.service';
import { AssignmentAccess } from '../assignment/assignment-access';
import { Metadata } from 'src/model/schemas/metadata.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Message } from 'src/model/schemas/message.schema';
import { CacheAnswer } from 'src/model/schemas/cacheAnswer.schema';
import { fakeModel } from '../../../test/helpers/fake-model';

describe('ChatService', () => {
  let service: ChatService;
  let models: Record<string, any>;

  beforeEach(async () => {
    models = Object.fromEntries(
      [Metadata, ChatSession, DocumentFile, Message, CacheAnswer].map(
        (schema) => [schema.name, fakeModel()],
      ),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: AssignmentAccess, useValue: {} },
        ...Object.entries(models).map(([name, model]) => ({
          provide: getModelToken(name),
          useValue: model,
        })),
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
