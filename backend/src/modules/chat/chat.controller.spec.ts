import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { getModelToken } from '@nestjs/mongoose';
import { of } from 'rxjs';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { ChatController } from './chat.controller';
import { ChatStreamService } from './chat-stream.service';
import { ChatService } from './chat.service';
import { AssignmentAccess } from '../assignment/assignment-access';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { Metadata } from 'src/model/schemas/metadata.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Message } from 'src/model/schemas/message.schema';
import { CacheAnswer } from 'src/model/schemas/cacheAnswer.schema';
import { Role } from 'src/model/schemas/user.schema';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';

// Boundary bên ngoài: client LLM (Groq, Gemini) và service xử lý file (axios).
const mockGroqCreate = jest.fn();
jest.mock('groq-sdk', () => ({
  __esModule: true,
  default: function Groq() {
    return {
      chat: { completions: { create: (...args) => mockGroqCreate(...args) } },
    };
  },
}));
const mockGetGenerativeModel = jest.fn();
jest.mock('@google/generative-ai', () => ({
  ...jest.requireActual('@google/generative-ai'),
  GoogleGenerativeAI: function GoogleGenerativeAI() {
    return { getGenerativeModel: (...args) => mockGetGenerativeModel(...args) };
  },
}));
const mockAxiosPost = jest.fn();
jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args) => mockAxiosPost(...args) },
}));

// Hai model Gemini phải khác tên để test phân biệt được lời gọi nhẹ và lời gọi trả lời.
const LIGHT_MODEL = 'gemini-light-test';
const ANSWER_MODEL = 'gemini-answer-test';

const LLM_UNAVAILABLE =
  'Hệ thống đang gặp sự cố, vui lòng thử lại sau ít phút hoặc liên hệ với giảng viên phụ trách để được hỗ trợ.';

const providerError = () =>
  Object.assign(new Error('provider down'), { status: 500 });

const groqReply = (content: string) => ({
  choices: [{ message: { content } }],
});

const geminiJson = (value: object) => ({
  generateContent: jest.fn().mockResolvedValue({
    response: { text: () => JSON.stringify(value) },
  }),
});

describe('ChatController (HTTP)', () => {
  let app: INestApplication;
  let chatSessionModel: any;
  let messageModel: any;
  let documentFileModel: any;

  const courseId = newId();
  const owner = { userId: newId(), role: Role.USER };
  const stranger = { userId: newId(), role: Role.USER };
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };
  const ownSessionId = newId();

  const classifyAs = (intent: object) =>
    mockGroqCreate.mockImplementation(async (params) => {
      if (params.response_format) return groqReply(JSON.stringify(intent));
      return groqReply('câu hỏi đã viết lại');
    });

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.GEMINI_MODEL_LIGHT = LIGHT_MODEL;
    process.env.GEMINI_MODEL_ANSWER = ANSWER_MODEL;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    chatSessionModel = fakeModel([
      { _id: ownSessionId, userId: owner.userId, courseId, title: 'Phiên' },
    ]);
    messageModel = fakeModel();
    documentFileModel = fakeModel();

    classifyAs({ intent: 'PROBLEM_SOLVING', level: 'EASY' });
    mockGetGenerativeModel.mockImplementation(() =>
      geminiJson({ answer: 'Đáp án', summary: 'Tóm tắt' }),
    );
    mockAxiosPost.mockResolvedValue({
      data: [{ chunks: 0, text: 'đoạn 1', embedding: [0.1] }],
    });

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [ChatController],
      providers: [
        ChatService,
        JwtStrategy,
        { provide: AssignmentAccess, useValue: {} },
        { provide: ChatStreamService, useValue: {} },
        {
          provide: HttpService,
          useValue: {
            post: () => of({ data: { embeddings: [[0.1, 0.2]] } }),
          },
        },
        { provide: getModelToken(Metadata.name), useValue: fakeModel() },
        {
          provide: getModelToken(ChatSession.name),
          useValue: chatSessionModel,
        },
        {
          provide: getModelToken(DocumentFile.name),
          useValue: documentFileModel,
        },
        { provide: getModelToken(Message.name), useValue: messageModel },
        { provide: getModelToken(CacheAnswer.name), useValue: fakeModel() },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app.close();
    delete process.env.GEMINI_MODEL_LIGHT;
    delete process.env.GEMINI_MODEL_ANSWER;
    jest.mocked(console.log).mockRestore();
    jest.mocked(console.warn).mockRestore();
    jest.mocked(console.error).mockRestore();
    mockGroqCreate.mockReset();
    mockGetGenerativeModel.mockReset();
    mockAxiosPost.mockReset();
  });

  const http = () => request(app.getHttpServer());

  describe('POST /chat/semantic-chunk', () => {
    const upload = () =>
      http()
        .post('/chat/semantic-chunk')
        .field('courseId', courseId)
        .field('userID', stranger.userId)
        .attach('file', Buffer.from('# Đề bài'), 'de-bai.md');

    it('trả 401 khi chưa đăng nhập', async () => {
      await upload().expect(401);
      expect(documentFileModel.docs).toHaveLength(0);
    });

    it('trả 403 với vai trò user', async () => {
      await upload().set('Cookie', authCookie(owner)).expect(403);
      expect(documentFileModel.docs).toHaveLength(0);
    });

    it('lấy userId từ token, bỏ qua userID trong body', async () => {
      await upload().set('Cookie', authCookie(lecturer)).expect(201);
      expect(documentFileModel.docs).toHaveLength(1);
      expect(documentFileModel.docs[0].userId).toBe(lecturer.userId);
    });
  });

  describe('POST /chat/test-chunk', () => {
    const body = { courseId, question: 'q', k: 3 };

    it('trả 401 khi chưa đăng nhập', async () => {
      await http().post('/chat/test-chunk').send(body).expect(401);
    });

    it('trả 403 với giảng viên', async () => {
      await http()
        .post('/chat/test-chunk')
        .set('Cookie', authCookie(lecturer))
        .send(body)
        .expect(403);
    });

    it('cho admin dùng', async () => {
      await http()
        .post('/chat/test-chunk')
        .set('Cookie', authCookie(admin))
        .send(body)
        .expect(201);
    });
  });

  describe('DELETE /chat/deleteChatSession', () => {
    const remove = () =>
      http()
        .delete('/chat/deleteChatSession')
        .send({ chatSessionID: ownSessionId });

    it('trả 401 khi chưa đăng nhập', async () => {
      await remove().expect(401);
      expect(chatSessionModel.docs).toHaveLength(1);
    });

    it('trả 404 và không xoá khi không phải chủ phiên', async () => {
      await remove().set('Cookie', authCookie(stranger)).expect(404);
      expect(chatSessionModel.docs).toHaveLength(1);
    });

    it('cho chủ phiên xoá', async () => {
      await remove().set('Cookie', authCookie(owner)).expect(200);
      expect(chatSessionModel.docs).toHaveLength(0);
    });
  });

  describe.each([['get-session-by-id'], ['get-messages']])(
    'GET /chat/%s/:chatSessionID',
    (path) => {
      const get = () => http().get(`/chat/${path}/${ownSessionId}`);

      it('trả 401 khi chưa đăng nhập', async () => {
        await get().expect(401);
      });

      it('trả 404 khi không phải chủ phiên', async () => {
        await get().set('Cookie', authCookie(stranger)).expect(404);
      });

      it('trả dữ liệu cho chủ phiên', async () => {
        const res = await get().set('Cookie', authCookie(owner)).expect(200);
        expect(res.body.data).toBeTruthy();
      });

      it('trả 404 khi id không đúng định dạng ObjectId', async () => {
        await http()
          .get(`/chat/${path}/not-an-id`)
          .set('Cookie', authCookie(owner))
          .expect(404);
      });
    },
  );

  describe('POST /chat/question', () => {
    const question = 'Nhiệm vụ 2 yêu cầu gì?';
    const ask = (user: { userId: string; role: Role }) =>
      http()
        .post('/chat/question')
        .set('Cookie', authCookie(user))
        .send({ question, courseId, chatSessionID: ownSessionId });

    it('trả 404 và không ghi tin nhắn khi không phải chủ phiên', async () => {
      await ask(stranger).expect(404);
      expect(messageModel.docs).toHaveLength(0);
      expect(mockGroqCreate).not.toHaveBeenCalled();
    });

    it('trả lời cho chủ phiên', async () => {
      const res = await ask(owner).expect(201);
      expect(res.body).toEqual({
        message: 'success',
        answer: 'Đáp án',
        chatSessionID: ownSessionId,
      });
      expect(messageModel.docs).toHaveLength(2);
    });

    it('dùng câu hỏi gốc khi viết lại câu hỏi thất bại', async () => {
      messageModel.docs.push({
        _id: newId(),
        sessionId: ownSessionId,
        type: 'user',
        content: 'câu trước',
        contextContent: 'câu trước',
      });
      mockGroqCreate.mockImplementation(async (params) => {
        if (params.response_format) {
          return groqReply(
            JSON.stringify({ intent: 'PROBLEM_SOLVING', level: 'EASY' }),
          );
        }
        throw providerError();
      });
      mockGetGenerativeModel.mockImplementation(({ model }) =>
        model === LIGHT_MODEL
          ? { generateContent: jest.fn().mockRejectedValue(providerError()) }
          : geminiJson({ answer: 'Đáp án', summary: 'Tóm tắt' }),
      );

      const res = await ask(owner).expect(201);

      expect(res.body.answer).toBe('Đáp án');
      const saved = messageModel.docs.find(
        (m) => m.type === 'user' && m.content === question,
      );
      expect(saved.contextContent).toBe(question);
    });

    it('trả 503 và log một lần khi phân loại câu hỏi thất bại', async () => {
      mockGroqCreate.mockRejectedValue(providerError());
      mockGetGenerativeModel.mockImplementation(() => ({
        generateContent: jest.fn().mockRejectedValue(providerError()),
      }));

      const res = await ask(owner).expect(503);

      expect(res.body.message).toBe(LLM_UNAVAILABLE);
      expect(console.error).toHaveBeenCalledTimes(1);
      expect(messageModel.docs).toHaveLength(0);
    });

    it.each([
      [{ intent: 'SOMETHING_ELSE', level: 'NULL' }],
      [{ intent: 'PROBLEM_SOLVING', level: 'NULL' }],
    ])('trả 503 khi bộ phân loại trả %j', async (intent) => {
      classifyAs(intent);

      const res = await ask(owner).expect(503);

      expect(res.body.message).toBe(LLM_UNAVAILABLE);
      expect(console.error).toHaveBeenCalledTimes(1);
      expect(messageModel.docs).toHaveLength(0);
    });

    it('trả 404 khi chatSessionID không đúng định dạng ObjectId', async () => {
      await http()
        .post('/chat/question')
        .set('Cookie', authCookie(owner))
        .send({ question, courseId, chatSessionID: 'not-an-id' })
        .expect(404);
      expect(messageModel.docs).toHaveLength(0);
    });

    it('trả 503 và không lưu câu báo lỗi khi LLM trả lời thất bại', async () => {
      mockGetGenerativeModel.mockImplementation(() => ({
        generateContent: jest.fn().mockRejectedValue(providerError()),
      }));

      const res = await ask(owner).expect(503);

      expect(res.body.message).toBe(LLM_UNAVAILABLE);
      expect(console.error).toHaveBeenCalledTimes(1);
      expect(messageModel.docs).toHaveLength(0);
    });

    it('trả 503 khi suy luận câu khó (HARD) thất bại', async () => {
      classifyAs({ intent: 'PROBLEM_SOLVING', level: 'HARD' });
      mockGetGenerativeModel.mockImplementation(() => ({
        startChat: () => ({
          sendMessage: jest.fn().mockRejectedValue(providerError()),
        }),
      }));

      const res = await ask(owner).expect(503);

      expect(res.body.message).toBe(LLM_UNAVAILABLE);
      expect(console.error).toHaveBeenCalledTimes(1);
      expect(messageModel.docs).toHaveLength(0);
    });

    it('trả 503 khi tóm tắt lịch sử dài thất bại', async () => {
      const longText = 'nội dung dài '.repeat(100);
      // Tóm tắt dài hạn đọc từ tin thứ 12 trở đi (skip 11), nên cần đủ 13 tin
      // để Mongo thật cũng trả về dữ liệu.
      const seeded = Array.from({ length: 13 }, (_, i) =>
        i % 2 === 0 ? 'user' : 'assistant',
      );
      for (const type of seeded) {
        messageModel.docs.push({
          _id: newId(),
          sessionId: ownSessionId,
          type,
          content: longText,
          contextContent: longText,
          summary: longText,
        });
      }
      mockGroqCreate.mockImplementation(async (params) => {
        if (params.response_format) {
          return groqReply(
            JSON.stringify({ intent: 'PROBLEM_SOLVING', level: 'EASY' }),
          );
        }
        throw providerError();
      });
      mockGetGenerativeModel.mockImplementation(({ model }) =>
        model === LIGHT_MODEL
          ? { generateContent: jest.fn().mockRejectedValue(providerError()) }
          : geminiJson({ answer: 'Đáp án', summary: 'Tóm tắt' }),
      );

      const res = await ask(owner).expect(503);

      expect(res.body.message).toBe(LLM_UNAVAILABLE);
      expect(console.error).toHaveBeenCalledTimes(1);
      expect(messageModel.docs).toHaveLength(seeded.length);
    });

    it('trả 500 thay vì mã thành công khi gặp lỗi không lường trước', async () => {
      messageModel.mockImplementation(() => ({
        save: jest.fn().mockRejectedValue(new Error('db down')),
      }));

      const res = await ask(owner).expect(500);

      expect(res.body.message).toBe(
        'An error occurred while processing your question.',
      );
      expect(console.error).toHaveBeenCalledTimes(1);
    });
  });
});
