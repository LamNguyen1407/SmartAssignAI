import { Logger } from '@nestjs/common';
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
    process.env.GROQ_MODEL_LARGE = 'groq-large-test';
    process.env.GROQ_MODEL_SMALL = 'groq-small-test';
    process.env.GEMINI_MODEL_LIGHT = 'gemini-light-test';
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

  afterEach(() => {
    delete process.env.GROQ_MODEL_LARGE;
    delete process.env.GROQ_MODEL_SMALL;
    delete process.env.GEMINI_MODEL_LIGHT;
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('configured LLM models', () => {
    let groqCreate: jest.Mock;
    let getGenerativeModel: jest.Mock;

    beforeEach(() => {
      groqCreate = jest.fn();
      getGenerativeModel = jest.fn();
      (service as any).groq = { chat: { completions: { create: groqCreate } } };
      (service as any).genAI = { getGenerativeModel };
    });

    it('rewriteQuestion asks the large Groq model', async () => {
      groqCreate.mockResolvedValue({
        model: 'groq-large-test',
        choices: [{ message: { content: 'rewritten' } }],
      });

      await expect(service.rewriteQuestion('q', 'ctx')).resolves.toBe(
        'rewritten',
      );
      expect(groqCreate).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'groq-large-test' }),
      );
    });

    it('summaryContext asks the small Groq model', async () => {
      groqCreate.mockResolvedValue({
        choices: [{ message: { content: 'summary' } }],
      });

      await expect(service.summaryContext('conversation')).resolves.toBe(
        'summary',
      );
      expect(groqCreate).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'groq-small-test' }),
      );
    });

    it('rewriteQuestion falls back to the light Gemini model when Groq fails', async () => {
      groqCreate.mockRejectedValue(new Error('groq down'));
      getGenerativeModel.mockReturnValue({
        generateContent: jest
          .fn()
          .mockResolvedValue({ response: { text: () => 'from gemini' } }),
      });

      await expect(service.rewriteQuestion('q', 'ctx')).resolves.toBe(
        'from gemini',
      );
      expect(getGenerativeModel).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-light-test' }),
      );
    });

    it('logs one llm_call line for a successful call', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      groqCreate.mockResolvedValue({
        model: 'groq-large-test',
        choices: [{ message: { content: 'rewritten' } }],
      });

      await service.rewriteQuestion('q', 'ctx');

      const calls = log.mock.calls.filter(([m]) =>
        String(m).startsWith('llm_call'),
      );
      expect(calls).toHaveLength(1);
      expect(String(calls[0][0])).toMatch(
        /^llm_call role=rewrite requested=groq-large-test/,
      );
    });
  });
});
