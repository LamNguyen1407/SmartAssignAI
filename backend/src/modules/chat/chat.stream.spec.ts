import { HttpModule } from '@nestjs/axios';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import { everyAccountExists } from '../../../test/helpers/accounts';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import {
  readContractFixture,
  readContractJson,
} from '../../../test/helpers/contract-fixtures';
import {
  FakeAiHandler,
  sendJson,
  sleep,
  sseFrame,
  sseHeaders,
  startFakeAiServer,
  writeChunks,
} from '../../../test/helpers/fake-ai-server';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { AiClientService } from '../ai/ai-client.service';
import { SseParser } from '../ai/sse-parser';
import { AssignmentAccess } from '../assignment/assignment-access';
import { ConsentService, LLM_CONSENT_VERSION } from '../me/consent.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { ChatQuotaService } from './chat-quota.service';
import { ChatController } from './chat.controller';
import { ChatService, NEW_SESSION_TITLE } from './chat.service';
import { ChatStreamService } from './chat-stream.service';
import { toUserRef } from './user-ref';

const TOKEN = 'T'.repeat(40);
const USER_REF_SECRET = 'S'.repeat(32);
const REQUEST_ID = 'test-req-0001';
const F5 = readContractFixture('ai-contract/answer-stream.sse');
const F6 = readContractFixture('browser-contract/chat-stream.sse');
const F9 = readContractFixture('ai-contract/answer-stream-retrieval.sse');
const F10 = readContractFixture('browser-contract/chat-stream-retrieval.sse');
const F18 = readContractFixture('ai-contract/answer-stream-faq.sse');
const F19 = readContractFixture('browser-contract/chat-stream-faq.sse');
const QUESTION = 'Hàm normalizePlate trả về gì khi biển số không hợp lệ?';

interface Frame {
  event: string;
  data: any;
}
const F5_FRAMES: Frame[] = F5.split('\n\n')
  .filter((f) => f.startsWith('event:'))
  .map((f) => {
    const [event, data] = f.split('\n');
    return {
      event: event.slice('event: '.length),
      data: JSON.parse(data.slice('data: '.length)),
    };
  });
const frameOf = (name: string): Frame =>
  JSON.parse(JSON.stringify(F5_FRAMES.find((f) => f.event === name)));
const writeFrames = (res: any, frames: Frame[]) =>
  res.write(frames.map((f) => sseFrame(f.event, f.data)).join(''));

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

const shapeOf = (value: unknown): unknown => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as object).map(([k, v]) => [k, shapeOf(v)]),
    );
  }
  return typeof value;
};

const eventually = async (check: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 40; i++) {
    if (await check()) return true;
    await sleep(25);
  }
  return false;
};

describe('POST /chat/sessions/:id/messages/stream', () => {
  let app: INestApplication;
  let ai: Awaited<ReturnType<typeof startFakeAiServer>>;
  let aiHandler: FakeAiHandler;
  let sessionModel: any;
  let messageModel: any;
  let assignmentModel: any;
  let userModel: any;
  let logged: unknown[][];

  const courseId = newId();
  const owner = { userId: newId(), role: Role.USER };
  const stranger = { userId: newId(), role: Role.USER };
  const assignmentId = newId();
  const specId = newId();
  const sessionId = newId();
  const legacySessionId = newId();
  const otherSessionId = newId();

  const assignmentSeed = (extra: object = {}) => ({
    _id: assignmentId,
    courseId,
    semester: 'HK251',
    index: 1,
    title: 'Bài A',
    status: 'open',
    lecturerIds: [],
    protectedIdentifiers: ['normalizePlate', 'calculateFee'],
    currentSpecId: specId,
    ...extra,
  });
  const sessionSeed = (_id: string, extra: object = {}) => ({
    _id,
    userId: owner.userId,
    courseId,
    title: NEW_SESSION_TITLE,
    summaryContext: '',
    assignmentId,
    ...extra,
  });

  const defaultAi: FakeAiHandler = async (_req, res) => {
    sseHeaders(res);
    await writeChunks(res, F5);
    res.end();
  };

  async function boot(
    opts: {
      assignments?: object[];
      sessions?: object[];
      messages?: object[];
      users?: object[];
      idleMs?: number;
      ticket?: { userId: string; day: string };
      refunded?: boolean;
    } = {},
  ) {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    ai = await startFakeAiServer((req, res) => aiHandler(req, res));
    assignmentModel = fakeModel(opts.assignments ?? [assignmentSeed()]);
    sessionModel = fakeModel(
      opts.sessions ?? [
        sessionSeed(sessionId),
        sessionSeed(legacySessionId, { assignmentId: undefined }),
        sessionSeed(otherSessionId, { userId: stranger.userId }),
      ],
    );
    messageModel = fakeModel(opts.messages ?? []);
    // Người dùng đã đồng ý bản hiện hành (F12), trừ khi ca test nêu khác.
    userModel = fakeModel(
      opts.users ?? [
        {
          _id: owner.userId,
          llmConsentAt: new Date(),
          llmConsentVersion: LLM_CONSENT_VERSION,
        },
        {
          _id: stranger.userId,
          llmConsentAt: new Date(),
          llmConsentVersion: LLM_CONSENT_VERSION,
        },
      ],
    );
    const config: AiServiceConfig = {
      baseUrl: ai.url,
      token: TOKEN,
      requestTimeoutMs: 2000,
      streamIdleTimeoutMs: opts.idleMs ?? 1000,
      draftTimeoutMs: 2000,
      specMaxBytes: 1024,
      chatMaxCodeLines: 10,
      chatHistoryMaxMessages: 40,
      userRefSecret: USER_REF_SECRET,
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        HttpModule,
        ThrottlerModule.forRoot([
          { name: 'chat-ip', ttl: 60_000, limit: 1000 },
          { name: 'chat-user', ttl: 60_000, limit: 1000 },
        ]),
      ],
      controllers: [ChatController],
      providers: [
        ChatService,
        everyAccountExists,
        ChatStreamService,
        AssignmentAccess,
        ConsentService,
        AiClientService,
        JwtStrategy,
        { provide: AI_SERVICE_CONFIG, useValue: config },
        {
          provide: ChatQuotaService,
          useValue: {
            consume: async () => opts.ticket ?? null,
            refund: async () => opts.refunded ?? false,
          },
        },
        { provide: getModelToken(Assignment.name), useValue: assignmentModel },
        { provide: getModelToken(ChatSession.name), useValue: sessionModel },
        { provide: getModelToken(Message.name), useValue: messageModel },
        { provide: getModelToken(User.name), useValue: userModel },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  }

  beforeEach(() => {
    aiHandler = defaultAi;
    logged = [];
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args));
    }
  });

  afterEach(async () => {
    await app?.close();
    await ai?.close();
    jest.restoreAllMocks();
  });

  const url = (path: string) =>
    `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}${path}`;

  // Đọc thân response theo từng chunk, ghi lại thời điểm tới.
  async function ask(
    question: unknown = QUESTION,
    opts: {
      id?: string;
      who?: { userId: string; role: Role };
      requestId?: string;
      signal?: AbortSignal;
      onChunk?: (text: string) => void;
    } = {},
  ) {
    const started = Date.now();
    const response = await fetch(
      url(`/chat/sessions/${opts.id ?? sessionId}/messages/stream`),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: authCookie(opts.who ?? owner),
          'X-Request-Id': opts.requestId ?? REQUEST_ID,
        },
        body: JSON.stringify({ question }),
        signal: opts.signal,
      },
    );
    const headersAt = Date.now() - started;
    const chunks: { at: number; text: string }[] = [];
    const decoder = new TextDecoder();
    const reader = response.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      chunks.push({ at: Date.now() - started, text });
      opts.onChunk?.(text);
    }
    const text = chunks.map((c) => c.text).join('');
    const isSse = (response.headers.get('content-type') ?? '').includes(
      'text/event-stream',
    );
    const events = isSse
      ? new SseParser()
          .push(text)
          .map((e) => ({ event: e.event, data: JSON.parse(e.data) }))
      : [];
    return {
      status: response.status,
      headers: response.headers,
      headersAt,
      chunks,
      text,
      events,
      json: isSse ? undefined : (JSON.parse(text || 'null') as any),
    };
  }

  const names = (r: { events: Frame[] }) => r.events.map((e) => e.event);
  const stored = () => messageModel.docs;
  const aiBody = () => ai.requests[0].json;
  const logText = () => JSON.stringify(logged);

  it('streams step, delta and final, then stores two messages', async () => {
    await boot();
    const r = await ask();
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe(
      'text/event-stream; charset=utf-8',
    );
    expect(r.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(r.headers.get('x-accel-buffering')).toBe('no');
    expect(names(r)).toEqual([
      'step',
      'step',
      'delta',
      'delta',
      'step',
      'final',
    ]);
    const final = r.events.find((e) => e.event === 'final')!.data;
    const [userMsg, assistantMsg] = stored();
    expect(final.messageId).toBe(String(assistantMsg._id));
    expect(final.userMessageId).toBe(String(userMsg._id));
    expect(userMsg).toMatchObject({
      sessionId,
      type: 'user',
      content: QUESTION,
    });
    expect(userMsg.status).toBeUndefined();
    expect(assistantMsg).toMatchObject({
      type: 'assistant',
      content: frameOf('final').data.answer,
      status: 'answered',
      mode: 'full_context',
      traceId: '0af7651916cd43dd8448eb211c80319c',
      usage: frameOf('final').data.usage,
      checks: { citationsDropped: 0, codeBlocksReplaced: 0 },
    });
    expect(assistantMsg.citations[0].sectionNo).toBe('3.1');
    expect(r.text).not.toContain('event: memory');
    expect(r.text).not.toContain('ping');
  });

  it('final keeps fields unknown to the backend', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      const final = frameOf('final');
      final.data.futureField = 1;
      writeFrames(res, [final]);
      res.end();
    };
    await boot();
    const r = await ask();
    const final = r.events.find((e) => e.event === 'final')!.data;
    expect(final.futureField).toBe(1);
    const keys = Object.keys(final);
    expect(keys.slice(-3)).toEqual([
      'futureField',
      'messageId',
      'userMessageId',
    ]);
  });

  it('browser stream matches the contract fixture', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      await writeChunks(res, F5, { chunkBytes: 7 });
      res.end();
    };
    await boot();
    const r = await ask();
    const normalized = r.text
      .replace(
        /"messageId":"[0-9a-f]{24}"/,
        '"messageId":"665f00000000000000000704"',
      )
      .replace(
        /"userMessageId":"[0-9a-f]{24}"/,
        '"userMessageId":"665f00000000000000000703"',
      );
    expect(normalized).toBe(F6);
  });

  it('browser stream matches the retrieval fixture', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      await writeChunks(res, F9, { chunkBytes: 7 });
      res.end();
    };
    await boot();
    const r = await ask();
    const normalized = r.text
      .replace(
        /"messageId":"[0-9a-f]{24}"/,
        '"messageId":"665f00000000000000000706"',
      )
      .replace(
        /"userMessageId":"[0-9a-f]{24}"/,
        '"userMessageId":"665f00000000000000000705"',
      );
    expect(normalized).toBe(F10);
  });

  it('browser stream matches the FAQ fixture and the FAQ citation is stored', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      await writeChunks(res, F18, { chunkBytes: 7 });
      res.end();
    };
    await boot();
    const r = await ask();
    const normalized = r.text
      .replace(
        /"messageId":"[0-9a-f]{24}"/,
        '"messageId":"665f00000000000000000704"',
      )
      .replace(
        /"userMessageId":"[0-9a-f]{24}"/,
        '"userMessageId":"665f00000000000000000703"',
      );
    expect(normalized).toBe(F19);
    const answer = stored()[1];
    expect(answer.citations[0]).toMatchObject({
      kind: 'faq',
      page: null,
      sectionNo: null,
    });
    expect(answer.checks.faqUnits).toBe(1);
  });

  it('stores codeBlocksReviewed but not retrieval', async () => {
    let upstream = F9.replace(
      '"codeBlocksReviewed":0',
      '"codeBlocksReviewed":1',
    );
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      await writeChunks(res, upstream);
      res.end();
    };
    await boot();
    await ask();
    const reviewed = stored()[1];
    expect(reviewed.checks.codeBlocksReviewed).toBe(1);
    expect(reviewed).not.toHaveProperty('retrieval');
    upstream = F5;
    await ask();
    expect(stored()[3].checks).not.toHaveProperty('codeBlocksReviewed');
  });

  it('forwards the first delta before final', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      writeFrames(res, [
        frameOf('step'),
        { event: 'delta', data: { text: 'a' } },
      ]);
      await sleep(500);
      writeFrames(res, [frameOf('final')]);
      res.end();
    };
    await boot();
    const r = await ask();
    const delta = r.chunks.find((c) => c.text.includes('event: delta'))!;
    const final = r.chunks.find((c) => c.text.includes('event: final'))!;
    expect(delta.at - r.headersAt).toBeLessThan(400);
    expect(final.at - delta.at).toBeGreaterThanOrEqual(400);
  });

  it('request body matches the answer-request contract', async () => {
    await boot({
      messages: [
        {
          _id: newId(),
          sessionId,
          type: 'user',
          content: 'Câu cũ',
          createdAt: new Date('2026-12-10T08:00:00Z'),
        },
      ],
    });
    await ask();
    const fixture = readContractJson('ai-contract/answer-request.json');
    const body = aiBody();
    expect(shapeOf(body)).toEqual(shapeOf(fixture));
    expect(shapeOf(body.policy)).toEqual(shapeOf(fixture.policy));
    expect(shapeOf(body.history[0])).toEqual(shapeOf(fixture.history[0]));
    expect(body.modeOverride).toBeNull();
    expect(body.requestId).toBe(REQUEST_ID);
    expect(ai.requests[0].headers['x-request-id']).toBe(REQUEST_ID);
  });

  it('sends history after summarizedUntil and the assignment policy', async () => {
    const ids = Array.from({ length: 45 }, () => newId());
    const at = (i: number) => new Date(Date.UTC(2026, 11, 1, 8, i));
    const messages = ids.map((id, i) => ({
      _id: id,
      sessionId,
      type: i % 2 === 0 ? 'user' : 'assistant',
      content: `tin ${i}`,
      createdAt: at(i),
    }));
    messages.push({
      _id: newId(),
      sessionId,
      type: 'assistant',
      content: '',
      createdAt: at(50),
    });
    messages.push({
      _id: newId(),
      sessionId: otherSessionId,
      type: 'user',
      content: 'phiên khác',
      createdAt: at(51),
    });
    await boot({
      sessions: [
        sessionSeed(sessionId, {
          summaryContext: 'Tóm tắt cũ',
          summarizedUntil: ids[2],
        }),
      ],
      messages,
    });
    await ask();
    const body = aiBody();
    // 45 tin, bỏ 3 tin tới mốc (0..2) và tin rỗng -> 42, lấy 40 tin gần nhất.
    expect(body.history).toHaveLength(40);
    expect(body.history.map((h: any) => h.id)).toEqual(ids.slice(5, 45));
    expect(body.history[0]).toEqual({
      id: ids[5],
      role: 'assistant',
      content: 'tin 5',
    });
    expect(body.history.some((h: any) => h.content === '')).toBe(false);
    expect(body.historySummary).toBe('Tóm tắt cũ');
    expect(body.policy).toEqual({
      protectedIdentifiers: ['normalizePlate', 'calculateFee'],
      maxCodeLines: 10,
    });
    expect(body.assignmentId).toBe(assignmentId);
    expect(body.specDocumentId).toBe(specId);
    expect(body.userRef).toBe(toUserRef(owner.userId, USER_REF_SECRET));
    expect(ai.requests[0].body).not.toContain(owner.userId);
  });

  it('second turn sends the first turn oldest first', async () => {
    await boot();
    await ask('Câu một');
    const second = await ask('Câu hai');
    expect(second.status).toBe(200);
    const [userMsg, assistantMsg] = stored();
    expect(ai.requests[1].json.history).toEqual([
      { id: String(userMsg._id), role: 'user', content: 'Câu một' },
      {
        id: String(assistantMsg._id),
        role: 'assistant',
        content: frameOf('final').data.answer,
      },
    ]);
    const messages = await fetch(url(`/chat/get-messages/${sessionId}`), {
      headers: { Cookie: authCookie(owner) },
    }).then((r) => r.json());
    expect(messages.data.slice(0, 2).map((m: any) => m.type)).toEqual([
      'user',
      'assistant',
    ]);
  });

  it('propagates the request id', async () => {
    await boot();
    const r = await ask(QUESTION, { requestId: 'test-req-0042' });
    expect(aiBody().requestId).toBe('test-req-0042');
    expect(ai.requests[0].headers['x-request-id']).toBe('test-req-0042');
    expect(r.headers.get('x-request-id')).toBe('test-req-0042');
    expect(logText()).toContain('test-req-0042');
  });

  it('stores memory only for an id sent in history', async () => {
    const historyId = newId();
    const seed = {
      _id: historyId,
      sessionId,
      type: 'user',
      content: 'Câu cũ',
      createdAt: new Date('2026-12-10T08:00:00Z'),
    };
    const withMemory =
      (summarizedUntil: string): FakeAiHandler =>
      async (_req, res) => {
        sseHeaders(res);
        const memory = frameOf('memory');
        memory.data.summarizedUntil = summarizedUntil;
        memory.data.historySummary = 'Tóm tắt mới';
        writeFrames(res, [frameOf('final'), memory]);
        res.end();
      };
    aiHandler = withMemory(historyId);
    await boot({ messages: [seed] });
    await ask();
    let session = sessionModel.docs.find((s: any) => s._id === sessionId);
    expect(session.summaryContext).toBe('Tóm tắt mới');
    expect(session.summarizedUntil).toBe(historyId);

    await app.close();
    await ai.close();
    aiHandler = withMemory(newId());
    await boot({ messages: [seed] });
    await ask();
    session = sessionModel.docs.find((s: any) => s._id === sessionId);
    expect(session.summaryContext).toBe('');
    expect(session.summarizedUntil).toBeUndefined();
  });

  it('sets the title once from suggestedTitle', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      const final = frameOf('final');
      final.data.suggestedTitle = 'Chuẩn hoá biển số';
      writeFrames(res, [final]);
      res.end();
    };
    await boot();
    await ask();
    const title = () =>
      sessionModel.docs.find((s: any) => s._id === sessionId).title;
    expect(title()).toBe('Chuẩn hoá biển số');
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      const final = frameOf('final');
      final.data.suggestedTitle = 'Tiêu đề khác';
      writeFrames(res, [final]);
      res.end();
    };
    await ask();
    expect(title()).toBe('Chuẩn hoá biển số');
  });

  it('error event is forwarded and nothing is stored', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      writeFrames(res, [
        frameOf('step'),
        { event: 'delta', data: { text: 'a' } },
        {
          event: 'error',
          data: { code: 'provider_unavailable', message: 'x', retryable: true },
        },
      ]);
      res.end();
    };
    await boot();
    const r = await ask();
    expect(names(r)).toEqual(['step', 'delta', 'error']);
    expect(r.events[2].data).toEqual({
      code: 'provider_unavailable',
      message: 'x',
      retryable: true,
    });
    expect(stored()).toHaveLength(0);
  });

  it.each([true, false])(
    'logs quota_refunded only after the refund is stored (%s)',
    async (refunded) => {
      aiHandler = (_req, res) => {
        sseHeaders(res);
        res.end(
          sseFrame('error', { code: 'x', message: 'x', retryable: true }),
        );
      };
      await boot({
        ticket: { userId: owner.userId, day: '2026-12-11' },
        refunded,
      });
      await ask();
      expect(await eventually(() => logText().includes('refund_due'))).toBe(
        true,
      );
      await sleep(25);
      expect(logText().includes(`quota_refunded requestId=${REQUEST_ID}`)).toBe(
        refunded,
      );
    },
  );

  it('client abort before final cancels upstream and stores nothing', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      writeFrames(res, [{ event: 'delta', data: { text: 'a' } }]);
      await new Promise<void>((resolve) => res.on('close', () => resolve()));
    };
    await boot();
    const controller = new AbortController();
    await ask(QUESTION, {
      signal: controller.signal,
      onChunk: () => controller.abort(),
    }).catch(() => undefined);
    await Promise.race([ai.requests[0].closed, sleep(1500)]);
    expect(ai.requests[0].clientClosed).toBe(true);
    expect(stored()).toHaveLength(0);
    expect(
      await eventually(async () => (await ask()).status === 200 || false),
    ).toBe(true);
  });

  it('idle upstream gives upstream_timeout', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      writeFrames(res, [{ event: 'delta', data: { text: 'a' } }]);
      await new Promise<void>((resolve) => res.on('close', () => resolve()));
    };
    await boot({ idleMs: 200 });
    const r = await ask();
    expect(names(r)).toEqual(['delta', 'error']);
    expect(r.events[1].data).toMatchObject({
      code: 'upstream_timeout',
      retryable: true,
    });
    expect(stored()).toHaveLength(0);
  });

  it('ping-only upstream gives upstream_timeout', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      writeFrames(res, [{ event: 'delta', data: { text: 'a' } }]);
      for (let i = 0; i < 40 && !res.destroyed; i++) {
        res.write(': ping\n\n');
        await sleep(50);
      }
    };
    await boot({ idleMs: 200 });
    const started = Date.now();
    const r = await ask();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(names(r)).toEqual(['delta', 'error']);
    expect(r.events[1].data.code).toBe('upstream_timeout');
  });

  it('upstream closing early gives upstream_incomplete', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      writeFrames(res, [
        frameOf('step'),
        { event: 'delta', data: { text: 'a' } },
      ]);
      res.end();
    };
    await boot();
    const r = await ask();
    expect(names(r)).toEqual(['step', 'delta', 'error']);
    expect(r.events[2].data).toMatchObject({
      code: 'upstream_incomplete',
      retryable: true,
    });
    expect(stored()).toHaveLength(0);
  });

  it('persist failure gives internal_error instead of final', async () => {
    await boot();
    messageModel.insertMany.mockRejectedValue(new Error('db down'));
    const r = await ask();
    expect(names(r)).toEqual([
      'step',
      'step',
      'delta',
      'delta',
      'step',
      'error',
    ]);
    expect(r.events.at(-1)!.data).toMatchObject({
      code: 'internal_error',
      retryable: true,
    });
    expect(r.text).not.toContain('event: final');
  });

  it('forwarded events are re-serialized', async () => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      res.write('event: delta\ndata: {"text": "Theo m\\u1ee5c 3.1"}\n\n');
      writeFrames(res, [frameOf('final')]);
      res.end();
    };
    await boot();
    const r = await ask();
    expect(r.text).toContain('event: delta\ndata: {"text":"Theo mục 3.1"}\n\n');
  });

  describe('concurrent questions on one session', () => {
    const holdFirst = (): { release: () => void; handler: FakeAiHandler } => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let calls = 0;
      const handler: FakeAiHandler = async (_req, res) => {
        sseHeaders(res);
        if (calls++ === 0) {
          writeFrames(res, [frameOf('step')]);
          await gate;
        }
        writeFrames(res, [frameOf('final')]);
        res.end();
      };
      return { release, handler };
    };

    it('gives one stream and one 409 session_busy, then frees the lock', async () => {
      const held = holdFirst();
      aiHandler = held.handler;
      await boot();
      const first = ask();
      await eventually(() => ai.requests.length === 1);
      const second = await ask();
      expect(second.status).toBe(409);
      expect(second.json).toEqual(err(409, 'session_busy'));
      expect(ai.requests).toHaveLength(1);
      held.release();
      expect((await first).status).toBe(200);
      const third = await ask();
      expect(third.status).toBe(200);
    });

    it('treats upper- and lower-case ids of one session as the same lock', async () => {
      const held = holdFirst();
      aiHandler = held.handler;
      await boot();
      // Mongoose casts a hex id of any case to the same ObjectId; the fake model compares strings.
      const findOne = sessionModel.findOne.bind(sessionModel);
      sessionModel.findOne = (filter: any, ...rest: any[]) =>
        findOne({ ...filter, _id: String(filter._id).toLowerCase() }, ...rest);
      const first = ask(QUESTION, { id: sessionId });
      await eventually(() => ai.requests.length === 1);
      const second = await ask(QUESTION, { id: sessionId.toUpperCase() });
      expect(second.status).toBe(409);
      expect(second.json).toEqual(err(409, 'session_busy'));
      expect(ai.requests).toHaveLength(1);
      held.release();
      expect((await first).status).toBe(200);
    });

    it('runs two different sessions in parallel', async () => {
      const held = holdFirst();
      aiHandler = held.handler;
      await boot({
        sessions: [
          sessionSeed(sessionId),
          sessionSeed(legacySessionId),
          sessionSeed(otherSessionId, { userId: stranger.userId }),
          sessionSeed(newId()),
        ],
      });
      const second = sessionModel.docs[3]._id;
      const first = ask();
      await eventually(() => ai.requests.length === 1);
      const other = await ask(QUESTION, { id: second });
      expect(other.status).toBe(200);
      held.release();
      await first;
    });

    it('deleting the session while it answers leaves no message of it behind', async () => {
      const held = holdFirst();
      aiHandler = held.handler;
      await boot();
      const pending = ask();
      await eventually(() => ai.requests.length === 1);
      const deleted = await fetch(url('/chat/deleteChatSession'), {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Cookie: authCookie(owner),
        },
        body: JSON.stringify({ chatSessionID: sessionId }),
      });
      expect(deleted.status).toBe(200);
      held.release();
      const r = await pending;
      expect(names(r)).toEqual(['step', 'error']);
      expect(r.events[1].data).toMatchObject({
        code: 'internal_error',
        retryable: true,
      });
      expect(
        stored().filter((m: any) => String(m.sessionId) === sessionId),
      ).toEqual([]);
    });

    it('frees the lock after an error event and after streamAnswer throws 503', async () => {
      let mode: 'error' | 'down' | 'ok' = 'error';
      aiHandler = async (_req, res) => {
        if (mode === 'down') return sendJson(res, 503, {});
        sseHeaders(res);
        writeFrames(res, [
          mode === 'error'
            ? {
                event: 'error',
                data: { code: 'internal_error', message: 'x', retryable: true },
              }
            : frameOf('final'),
        ]);
        res.end();
      };
      await boot();
      expect(names(await ask())).toEqual(['error']);
      mode = 'down';
      expect((await ask()).status).toBe(503);
      mode = 'ok';
      expect((await ask()).status).toBe(200);
    });
  });

  describe('errors before the stream', () => {
    const noAi = () => expect(ai.requests).toHaveLength(0);

    it('gives 404 for another user session and for malformed ids', async () => {
      await boot();
      const r = await ask(QUESTION, { id: otherSessionId });
      expect(r.status).toBe(404);
      expect((await ask(QUESTION, { id: 'zzz' })).status).toBe(404);
      expect((await ask(QUESTION, { id: newId() })).status).toBe(404);
      noAi();
    });

    it('gives 409 session_read_only for a legacy session', async () => {
      await boot();
      const r = await ask(QUESTION, { id: legacySessionId });
      expect(r.json).toEqual(err(409, 'session_read_only'));
      expect(r.headers.get('content-type')).toContain('application/json');
      noAi();
    });

    it('gives 409 assignment_unavailable when the assignment is not open or has no spec', async () => {
      await boot({ assignments: [assignmentSeed({ status: 'archived' })] });
      expect((await ask()).json).toEqual(err(409, 'assignment_unavailable'));
      await app.close();
      await ai.close();
      await boot({ assignments: [assignmentSeed({ currentSpecId: null })] });
      expect((await ask()).json).toEqual(err(409, 'assignment_unavailable'));
      noAi();
    });

    it('validates the question length in code points after trim', async () => {
      await boot();
      expect((await ask('a'.repeat(2001))).status).toBe(400);
      expect((await ask('   ')).status).toBe(400);
      expect((await ask(null)).status).toBe(400);
      expect((await ask('😀'.repeat(2000))).status).toBe(200);
      // 1.999 chữ + 2 ký tự U+FE0F = 2.001 code point
      expect((await ask('a'.repeat(1999) + '️️')).status).toBe(400);
    });

    it('trims the question before sending it to ai-api', async () => {
      await boot();
      await ask('a' + ' '.repeat(2500));
      expect(aiBody().question).toBe('a');
    });

    it('gives 503 upstream_unavailable when ai-api is down', async () => {
      await boot();
      await ai.close();
      const r = await ask();
      expect(r.status).toBe(503);
      expect(r.json).toEqual(err(503, 'upstream_unavailable'));
      expect(r.headers.get('content-type')).toContain('application/json');
    });

    it('gives 502 upstream_rejected when ai-api returns 422', async () => {
      aiHandler = (_req, res) =>
        sendJson(res, 422, { code: 'mode_not_supported', message: 'x' });
      await boot();
      const r = await ask();
      expect(r.json).toEqual(err(502, 'upstream_rejected'));
    });

    it('gives 503 upstream_unavailable when ai-api returns 401', async () => {
      aiHandler = (_req, res) => sendJson(res, 401, { code: 'unauthorized' });
      await boot();
      const r = await ask();
      expect(r.json).toEqual(err(503, 'upstream_unavailable'));
    });
  });

  describe('consent', () => {
    it('gives 409 llm_consent_required without consent, before ai-api and without the lock', async () => {
      await boot({ users: [{ _id: owner.userId }] });
      const r = await ask();
      expect(r.status).toBe(409);
      expect(r.json).toEqual(err(409, 'llm_consent_required'));
      expect(r.headers.get('content-type')).toContain('application/json');
      expect(ai.requests).toHaveLength(0);
      userModel.docs[0].llmConsentAt = new Date();
      userModel.docs[0].llmConsentVersion = LLM_CONSENT_VERSION;
      expect((await ask()).status).toBe(200);
    });

    it('gives the same answer for consent to an older version', async () => {
      await boot({
        users: [
          {
            _id: owner.userId,
            llmConsentAt: new Date(),
            llmConsentVersion: LLM_CONSENT_VERSION - 1,
          },
        ],
      });
      const r = await ask();
      expect(r.json).toEqual(err(409, 'llm_consent_required'));
      expect(ai.requests).toHaveLength(0);
    });

    it('checks the assignment before consent', async () => {
      await boot({
        users: [{ _id: owner.userId }],
        assignments: [assignmentSeed({ status: 'archived' })],
      });
      expect((await ask()).json).toEqual(err(409, 'assignment_unavailable'));
    });
  });

  it('logs no question, user id or token, and ends with the request id', async () => {
    await boot();
    await ask();
    const text = logText();
    expect(text).not.toContain(QUESTION);
    expect(text).not.toContain(owner.userId);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(frameOf('final').data.answer);
    expect(text).toContain(REQUEST_ID);
    expect(text).toContain(sessionId);
  });
});
