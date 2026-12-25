import { HttpModule } from '@nestjs/axios';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import {
  FakeAiHandler,
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { AiClientService } from '../ai/ai-client.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { MessageActionsService } from './message-actions.service';
import { MessageController } from './message.controller';

const REQUEST_ID = 'test-req-0001';
const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const REASON = 'Trích sai mục';

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

describe('POST /messages/:id/feedback', () => {
  let app: INestApplication;
  let ai: Awaited<ReturnType<typeof startFakeAiServer>>;
  let aiHandler: FakeAiHandler;
  let messages: any;
  let logged: unknown[][];

  const owner = { userId: newId(), role: Role.USER };
  const stranger = { userId: newId(), role: Role.USER };
  const sessionId = newId();
  const userMessageId = newId();
  const answerId = newId();
  const untracedId = newId();
  const legacyId = newId();

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    logged = [];
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args));
    }
    aiHandler = (_req, res) => sendJson(res, 202, { scored: true });
    ai = await startFakeAiServer((req, res) => aiHandler(req, res));
    const answer = (_id: string, extra: object) => ({
      _id,
      sessionId,
      type: 'assistant',
      content: 'Trả lời',
      ...extra,
    });
    messages = fakeModel([
      { _id: userMessageId, sessionId, type: 'user', content: 'Hỏi' },
      answer(answerId, { status: 'answered', traceId: TRACE_ID }),
      answer(untracedId, { status: 'answered', traceId: null }),
      answer(legacyId, {}),
    ]);
    const config: AiServiceConfig = {
      baseUrl: ai.url,
      token: 'T'.repeat(40),
      requestTimeoutMs: 2000,
      streamIdleTimeoutMs: 1000,
      draftTimeoutMs: 2000,
      specMaxBytes: 1024,
      chatMaxCodeLines: 10,
      chatHistoryMaxMessages: 40,
      userRefSecret: 'S'.repeat(32),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true }), HttpModule],
      controllers: [MessageController],
      providers: [
        MessageActionsService,
        AiClientService,
        JwtStrategy,
        { provide: AI_SERVICE_CONFIG, useValue: config },
        { provide: getModelToken(Message.name), useValue: messages },
        {
          provide: getModelToken(ChatSession.name),
          useValue: fakeModel([{ _id: sessionId, userId: owner.userId }]),
        },
        { provide: getModelToken(Escalation.name), useValue: fakeModel() },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app?.close();
    await ai?.close();
    jest.restoreAllMocks();
  });

  const rate = async (
    body: unknown,
    id = answerId,
    who: { userId: string; role: Role } | null = owner,
  ) => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const response = await fetch(
      `http://127.0.0.1:${port}/messages/${id}/feedback`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': REQUEST_ID,
          ...(who ? { Cookie: authCookie(who) } : {}),
        },
        body: JSON.stringify(body),
      },
    );
    return { status: response.status, json: await response.json() };
  };
  const stored = (id = answerId) =>
    messages.docs.find((d: any) => d._id === id).feedback;

  it('stores the rating with its reason and returns it', async () => {
    const r = await rate({ rating: 'wrong', reason: `  ${REASON} ` });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      messageId: answerId,
      feedback: {
        rating: 'wrong',
        reason: REASON,
        updatedAt: expect.stringMatching(/^\d{4}-.*\.\d{3}Z$/),
      },
    });
    expect(stored()).toEqual({
      rating: 'wrong',
      reason: REASON,
      updatedAt: new Date(r.json.feedback.updatedAt),
    });
  });

  it('overwrites an earlier rating and stores reason null when there is none', async () => {
    await rate({ rating: 'wrong', reason: REASON });
    const r = await rate({ rating: 'correct' });
    expect(r.json.feedback).toMatchObject({ rating: 'correct', reason: null });
    expect(stored()).toMatchObject({ rating: 'correct', reason: null });
    await rate({ rating: 'wrong', reason: '   ' });
    expect(stored().reason).toBeNull();
  });

  it('sends only the trace id and the rating to ai-api', async () => {
    await rate({ rating: 'wrong', reason: REASON });
    expect(ai.requests).toHaveLength(1);
    expect(ai.requests[0].url).toBe('/v1/feedback');
    expect(ai.requests[0].headers['x-request-id']).toBe(REQUEST_ID);
    expect(ai.requests[0].json).toEqual({ traceId: TRACE_ID, rating: 'wrong' });
    expect(ai.requests[0].body).not.toContain(REASON);
  });

  it('does not call ai-api for an answer without a trace', async () => {
    expect((await rate({ rating: 'correct' }, untracedId)).status).toBe(200);
    expect(stored(untracedId).rating).toBe('correct');
    expect(ai.requests).toHaveLength(0);
  });

  it.each([503, 422])(
    'still answers 200 when ai-api returns %i, and logs no reason text',
    async (status) => {
      aiHandler = (_req, res) => sendJson(res, status, {});
      const r = await rate({ rating: 'wrong', reason: REASON });
      expect(r.status).toBe(200);
      expect(stored().rating).toBe('wrong');
      const log = JSON.stringify(logged);
      expect(log).toContain('feedback_score_failed');
      expect(log).toContain(REQUEST_ID);
      expect(log).not.toContain(REASON);
      expect(log).not.toContain(owner.userId);
    },
  );

  it('hides messages of other users and malformed ids behind the same 404', async () => {
    const body = { rating: 'wrong' };
    for (const r of [
      await rate(body, answerId, stranger),
      await rate(body, 'abc'),
      await rate(body, newId()),
    ]) {
      expect(r.status).toBe(404);
      expect(r.json).toEqual(err(404, 'message_not_found'));
    }
    expect(stored()).toBeUndefined();
  });

  it('refuses a question and an answer from before v2', async () => {
    for (const id of [userMessageId, legacyId]) {
      const r = await rate({ rating: 'wrong' }, id);
      expect(r.status).toBe(409);
      expect(r.json).toEqual(err(409, 'message_not_rateable'));
      expect(stored(id)).toBeUndefined();
    }
  });

  it('validates the body', async () => {
    expect((await rate({ rating: 'up' })).status).toBe(400);
    expect(
      (await rate({ rating: 'wrong', reason: 'a'.repeat(501) })).status,
    ).toBe(400);
    expect(
      (await rate({ rating: 'wrong', reason: '😀'.repeat(500) })).status,
    ).toBe(200);
  });

  it('requires a cookie', async () => {
    expect((await rate({ rating: 'wrong' }, answerId, null)).status).toBe(401);
  });
});
