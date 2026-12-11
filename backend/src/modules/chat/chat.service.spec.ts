import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { getModelToken } from '@nestjs/mongoose';
import { ChatService } from './chat.service';
import { AssignmentAccess } from '../assignment/assignment-access';
import { Metadata } from 'src/model/schemas/metadata.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Message } from 'src/model/schemas/message.schema';
import { CacheAnswer } from 'src/model/schemas/cacheAnswer.schema';
import { Types } from 'mongoose';
import { fakeModel, newId } from '../../../test/helpers/fake-model';

describe('ChatService', () => {
  let service: ChatService;
  let models: Record<string, any>;

  beforeEach(async () => {
    // Groq SDK từ chối khởi tạo khi không có key; key giả, không gọi mạng.
    process.env.GROQ_API_KEY = 'test-key';
    process.env.GROQ_MODEL_LARGE = 'groq-large-test';
    process.env.GROQ_MODEL_SMALL = 'groq-small-test';
    process.env.GEMINI_MODEL_LIGHT = 'gemini-light-test';
    process.env.GEMINI_MODEL_ANSWER = 'gemini-answer-test';
    models = Object.fromEntries(
      [Metadata, ChatSession, DocumentFile, Message, CacheAnswer].map(
        (schema) => [schema.name, fakeModel()],
      ),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: HttpService, useValue: {} },
        { provide: AssignmentAccess, useValue: {} },
        ...Object.entries(models).map(([name, model]) => ({
          provide: getModelToken(name),
          useValue: model,
        })),
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
  });

  afterEach(() => {
    delete process.env.GROQ_MODEL_LARGE;
    delete process.env.GROQ_MODEL_SMALL;
    delete process.env.GEMINI_MODEL_LIGHT;
    delete process.env.GEMINI_MODEL_ANSWER;
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // metadatas và cacheanswers lưu courseId kiểu ObjectId; Mongoose không ép kiểu
  // trong aggregate pipeline, nên filter chuỗi không khớp document nào.
  describe('Atlas search filters by courseId', () => {
    const firstStage = (name: string) =>
      models[name].aggregate.mock.calls[0][0][0];

    it('queryVector filters by an ObjectId', async () => {
      const courseId = newId();

      await service.queryVector([0.1], 4, courseId);

      const value = firstStage(Metadata.name).$vectorSearch.filter.courseId;
      expect(value).toBeInstanceOf(Types.ObjectId);
      expect(value.toHexString()).toBe(courseId);
    });

    it('queryKeyword filters by an ObjectId', async () => {
      const courseId = newId();

      await service.queryKeyword('q', courseId, 4);

      const value = firstStage(Metadata.name).$search.compound.filter[0].equals
        .value;
      expect(value).toBeInstanceOf(Types.ObjectId);
      expect(value.toHexString()).toBe(courseId);
    });

    it('checkCache filters by an ObjectId', async () => {
      const courseId = newId();
      models[CacheAnswer.name].docs.push({ courseId, question: 'q' });
      jest.spyOn(service, 'embeddings').mockResolvedValue([[0.1]] as never);

      await service.checkCache('q', courseId);

      const value = firstStage(CacheAnswer.name).$vectorSearch.filter.courseId;
      expect(value).toBeInstanceOf(Types.ObjectId);
      expect(value.toHexString()).toBe(courseId);
    });

    it('keeps a courseId that is not an ObjectId hex string as is', async () => {
      await service.queryVector([0.1], 4, 'not-an-id');

      expect(firstStage(Metadata.name).$vectorSearch.filter.courseId).toBe(
        'not-an-id',
      );
    });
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

      expect(llmLines(log)).toEqual([
        'llm_call role=rewrite requested=groq-large-test served=groq-large-test',
      ]);
    });

    const gemini = (text: string) => ({
      response: { modelVersion: 'served-gemini', text: () => text },
    });
    const geminiModel = (text: string) =>
      getGenerativeModel.mockReturnValue({
        generateContent: jest.fn().mockResolvedValue(gemini(text)),
      });
    const llmLines = (log: jest.SpyInstance) =>
      log.mock.calls
        .map(([m]) => String(m))
        .filter((m) => m.startsWith('llm_call'));

    it('checkSimilarQuestion asks the light Gemini model and logs cache_check', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      geminiModel('{"check": true}');

      await expect(service.checkSimilarQuestion('a', 'b')).resolves.toBe(true);

      expect(getGenerativeModel).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-light-test' }),
      );
      expect(llmLines(log)).toEqual([
        'llm_call role=cache_check requested=gemini-light-test served=served-gemini',
      ]);
    });

    it('summaryContext logs the summary role for the Groq call', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      groqCreate.mockResolvedValue({
        model: 'served-groq',
        choices: [{ message: { content: 'summary' } }],
      });

      await service.summaryContext('conversation');

      expect(llmLines(log)).toEqual([
        'llm_call role=summary requested=groq-small-test served=served-groq',
      ]);
    });

    it('summaryContext logs the summary role for the Gemini fallback', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      groqCreate.mockRejectedValue(new Error('groq down'));
      geminiModel('summary');

      await service.summaryContext('conversation');

      expect(llmLines(log)).toEqual([
        'llm_call role=summary requested=gemini-light-test served=served-gemini',
      ]);
    });

    it('rewriteQuestion logs the rewrite role for the Gemini fallback', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      groqCreate.mockRejectedValue(new Error('groq down'));
      geminiModel('from gemini');

      await service.rewriteQuestion('q', 'ctx');

      expect(llmLines(log)).toEqual([
        'llm_call role=rewrite requested=gemini-light-test served=served-gemini',
      ]);
    });

    describe('classifyQuestion', () => {
      beforeEach(() => {
        jest.spyOn(service, 'getContext').mockResolvedValue('ctx' as never);
      });

      it('asks the large Groq model and logs classify', async () => {
        const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        groqCreate.mockResolvedValue({
          model: 'served-groq',
          choices: [
            { message: { content: '{"intent":"GENERAL","level":"NULL"}' } },
          ],
        });

        await expect(service.classifyQuestion('q', 'c')).resolves.toEqual({
          intent: 'GENERAL',
          level: 'NULL',
        });

        expect(groqCreate).toHaveBeenCalledWith(
          expect.objectContaining({ model: 'groq-large-test' }),
        );
        expect(llmLines(log)).toEqual([
          'llm_call role=classify requested=groq-large-test served=served-groq',
        ]);
      });

      it('falls back to the light Gemini model and logs classify', async () => {
        const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        groqCreate.mockRejectedValue(new Error('groq down'));
        geminiModel('{"intent":"GENERAL","level":"NULL"}');

        await service.classifyQuestion('q', 'c');

        expect(getGenerativeModel).toHaveBeenCalledWith(
          expect.objectContaining({ model: 'gemini-light-test' }),
        );
        expect(llmLines(log)).toEqual([
          'llm_call role=classify requested=gemini-light-test served=served-gemini',
        ]);
      });
    });

    it('reasoning asks the answer Gemini model and logs reasoning', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      jest.spyOn(service, 'getContext').mockResolvedValue('ctx' as never);
      const sendMessage = jest.fn().mockResolvedValue({
        response: {
          modelVersion: 'served-gemini',
          functionCalls: () => [
            { name: 'finalAnswer', args: { answer: 'a', summary: 's' } },
          ],
        },
      });
      getGenerativeModel.mockReturnValue({
        startChat: () => ({ sendMessage }),
      });

      await expect(service.reasoning('q', '', 'c')).resolves.toEqual({
        answer: 'a',
        summary: 's',
      });

      expect(getGenerativeModel).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-answer-test' }),
      );
      expect(llmLines(log)).toEqual([
        'llm_call role=reasoning requested=gemini-answer-test served=served-gemini',
      ]);
    });

    it('callLLM asks the answer Gemini model and logs answer', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      geminiModel('{"answer":"a","summary":"s"}');

      await expect(service.callLLM('prompt')).resolves.toEqual({
        answer: 'a',
        summary: 's',
      });

      expect(getGenerativeModel).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'gemini-answer-test' }),
      );
      expect(llmLines(log)).toEqual([
        'llm_call role=answer requested=gemini-answer-test served=served-gemini',
      ]);
    });
  });
});
