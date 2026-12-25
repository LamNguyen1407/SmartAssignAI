import { HttpModule } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { AddressInfo } from 'net';
import { configureApp } from 'src/app.setup';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import {
  CHAT_LIMITS_CONFIG,
  resolveChatLimitsConfig,
} from 'src/config/chat-limits';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatQuota } from 'src/model/schemas/chatQuota.schema';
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
import { AssignmentAccess } from '../assignment/assignment-access';
import { ConsentService, LLM_CONSENT_VERSION } from '../me/consent.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { ChatQuotaService, QUOTA_CLOCK } from './chat-quota.service';
import { ChatStreamService } from './chat-stream.service';
import { ChatController } from './chat.controller';
import { ChatService, NEW_SESSION_TITLE } from './chat.service';

const F5 = readContractFixture('ai-contract/answer-stream.sse');
const QUESTION = 'Hàm normalizePlate trả về gì khi biển số không hợp lệ?';
const DAY = '2026-12-11';
const DELTA = sseFrame('delta', { text: 'a' });

const eventually = async (check: () => boolean) => {
  for (let i = 0; i < 40; i++) {
    if (check()) return true;
    await sleep(25);
  }
  return false;
};

describe('limits of POST /chat/sessions/:id/messages/stream', () => {
  let app: NestExpressApplication;
  let ai: Awaited<ReturnType<typeof startFakeAiServer>>;
  let aiHandler: FakeAiHandler;
  let quotaModel: any;
  let messageModel: any;
  let logged: unknown[][];

  const student = { userId: newId(), role: Role.USER };
  const classmate = { userId: newId(), role: Role.USER };
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const noConsent = { userId: newId(), role: Role.USER };
  const assignmentId = newId();
  const draftAssignmentId = newId();
  const sessionId = newId();
  const legacySessionId = newId();
  const draftSessionId = newId();
  const classmateSessionId = newId();
  const lecturerSessionId = newId();
  const noConsentSessionId = newId();

  const session = (_id: string, userId: string, extra: object = {}) => ({
    _id,
    userId,
    title: NEW_SESSION_TITLE,
    summaryContext: '',
    assignmentId,
    ...extra,
  });
  const consented = (user: { userId: string }) => ({
    _id: user.userId,
    llmConsentAt: new Date(),
    llmConsentVersion: LLM_CONSENT_VERSION,
  });

  async function boot(
    opts: {
      used?: number;
      ipLimit?: number;
      userLimit?: number;
      env?: NodeJS.ProcessEnv;
    } = {},
  ) {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    ai = await startFakeAiServer((req, res) => aiHandler(req, res));
    messageModel = fakeModel();
    quotaModel = fakeModel(
      [student, classmate, lecturer, noConsent].map(({ userId }) => ({
        userId,
        day: DAY,
        count: opts.used ?? 0,
      })),
    );
    const aiConfig: AiServiceConfig = {
      baseUrl: ai.url,
      token: 'T'.repeat(40),
      requestTimeoutMs: 2000,
      streamIdleTimeoutMs: 300,
      draftTimeoutMs: 2000,
      specMaxBytes: 1024,
      chatMaxCodeLines: 10,
      chatHistoryMaxMessages: 40,
      userRefSecret: 'S'.repeat(32),
    };
    const models: [string, unknown][] = [
      [
        Assignment.name,
        fakeModel([
          {
            _id: assignmentId,
            status: 'open',
            lecturerIds: [],
            protectedIdentifiers: [],
            currentSpecId: newId(),
          },
          {
            _id: draftAssignmentId,
            status: 'draft',
            lecturerIds: [],
            protectedIdentifiers: [],
            currentSpecId: newId(),
          },
        ]),
      ],
      [
        ChatSession.name,
        fakeModel([
          session(sessionId, student.userId),
          session(legacySessionId, student.userId, { assignmentId: undefined }),
          session(draftSessionId, student.userId, {
            assignmentId: draftAssignmentId,
          }),
          session(classmateSessionId, classmate.userId),
          session(lecturerSessionId, lecturer.userId),
          session(noConsentSessionId, noConsent.userId),
        ]),
      ],
      [Message.name, messageModel],
      [
        User.name,
        fakeModel([
          consented(student),
          consented(classmate),
          consented(lecturer),
          { _id: noConsent.userId },
        ]),
      ],
      [ChatQuota.name, quotaModel],
    ];
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        HttpModule,
        ThrottlerModule.forRoot([
          { name: 'chat-ip', ttl: 60_000, limit: opts.ipLimit ?? 1000 },
          { name: 'chat-user', ttl: 60_000, limit: opts.userLimit ?? 1000 },
        ]),
      ],
      controllers: [ChatController],
      providers: [
        ChatService,
        everyAccountExists,
        ChatStreamService,
        ChatQuotaService,
        AssignmentAccess,
        ConsentService,
        AiClientService,
        JwtStrategy,
        { provide: AI_SERVICE_CONFIG, useValue: aiConfig },
        { provide: CHAT_LIMITS_CONFIG, useValue: resolveChatLimitsConfig({}) },
        {
          provide: QUOTA_CLOCK,
          useValue: () => new Date('2026-12-11T10:00:00Z'),
        },
        ...models.map(([name, useValue]) => ({
          provide: getModelToken(name),
          useValue,
        })),
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, opts.env ?? {});
    await listenLocal(app);
  }

  beforeEach(() => {
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      await writeChunks(res, F5);
      res.end();
    };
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

  async function ask(
    opts: {
      id?: string;
      who?: { userId: string; role: Role } | null;
      headers?: Record<string, string>;
      extraBody?: object;
      signal?: AbortSignal;
    } = {},
  ) {
    const who = opts.who === undefined ? student : opts.who;
    const response = await fetch(
      url(`/chat/sessions/${opts.id ?? sessionId}/messages/stream`),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(who ? { Cookie: authCookie(who) } : {}),
          ...opts.headers,
        },
        body: JSON.stringify({ question: QUESTION, ...opts.extraBody }),
        signal: opts.signal,
      },
    );
    const text = await response.text();
    const isJson = (response.headers.get('content-type') ?? '').includes(
      'application/json',
    );
    return {
      status: response.status,
      headers: response.headers,
      text,
      json: isJson ? JSON.parse(text) : undefined,
    };
  }

  const countOf = (who: { userId: string }) =>
    quotaModel.docs.find((d: any) => d.userId === who.userId && d.day === DAY)
      .count;
  const logText = () => JSON.stringify(logged);

  // Giữ câu trả lời lại sau `delta` đầu cho tới khi gọi release().
  const holdAfterDelta = () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    aiHandler = async (_req, res) => {
      sseHeaders(res);
      res.write(DELTA);
      await gate;
      await writeChunks(res, F5);
      res.end();
    };
    return release;
  };

  describe('daily quota', () => {
    it('returns the quota fixture when the day is used up', async () => {
      await boot({ used: 30 });
      const r = await ask();
      expect(r.status).toBe(429);
      expect(r.headers.get('content-type')).toContain('application/json');
      expect(r.json).toEqual(
        readContractJson('browser-contract/quota-exceeded.json'),
      );
      expect(ai.requests).toHaveLength(0);
      // Khoá phiên đã nhả: câu kế tiếp vẫn là lỗi quota, không phải session_busy.
      expect((await ask()).json.code).toBe('daily_quota_exceeded');
      expect(countOf(student)).toBe(30);
    });

    it('counts an answered question once', async () => {
      await boot({ used: 29 });
      expect((await ask()).text).toContain('event: final');
      expect(countOf(student)).toBe(30);
      expect(logText()).toContain('quota=consumed');
      expect((await ask()).status).toBe(429);
    });

    it('lecturers are exempt', async () => {
      await boot({ used: 30 });
      const r = await ask({ id: lecturerSessionId, who: lecturer });
      expect(r.status).toBe(200);
      expect(r.text).toContain('event: final');
      expect(countOf(lecturer)).toBe(30);
      expect(logText()).toContain('quota=exempt');
    });

    it('errors before the quota step do not consume', async () => {
      await boot();
      expect((await ask({ id: lecturerSessionId })).status).toBe(404);
      expect((await ask({ id: legacySessionId })).json.code).toBe(
        'session_read_only',
      );
      expect((await ask({ id: draftSessionId })).json.code).toBe(
        'assignment_unavailable',
      );
      expect(
        (await ask({ id: noConsentSessionId, who: noConsent })).json.code,
      ).toBe('llm_consent_required');
      expect(countOf(student)).toBe(0);
      expect(countOf(noConsent)).toBe(0);

      const release = holdAfterDelta();
      const first = ask();
      expect(await eventually(() => ai.requests.length === 1)).toBe(true);
      expect((await ask()).json.code).toBe('session_busy');
      release();
      await first;
      expect(countOf(student)).toBe(1);
    });
  });

  describe('refund', () => {
    // Đã tiêu một lượt rồi trả lại, không phải chưa từng tiêu.
    const expectRefunded = () => {
      expect(quotaModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
      expect(countOf(student)).toBe(4);
    };

    it('refunds when ai-api is down', async () => {
      await boot({ used: 4 });
      await ai.close();
      expect((await ask()).status).toBe(503);
      expectRefunded();
    });

    it('refunds when ai-api rejects the request', async () => {
      aiHandler = (_req, res) => sendJson(res, 422, { code: 'x' });
      await boot({ used: 4 });
      expect((await ask()).status).toBe(502);
      expectRefunded();
    });

    it('refunds when loading the history fails', async () => {
      await boot({ used: 4 });
      messageModel.find.mockImplementationOnce(() => {
        throw new Error('db down');
      });
      expect((await ask()).status).toBe(500);
      expectRefunded();
    });

    it('refunds on an upstream error event', async () => {
      aiHandler = async (_req, res) => {
        sseHeaders(res);
        res.write(DELTA);
        res.end(
          sseFrame('error', {
            code: 'provider_unavailable',
            message: 'x',
            retryable: true,
          }),
        );
      };
      await boot({ used: 4 });
      const r = await ask();
      expect(r.text).toContain('provider_unavailable');
      expectRefunded();
      expect(await eventually(() => logText().includes('quota='))).toBe(true);
      expect(logText()).toContain('quota=refund_due');
      expect(
        await eventually(() => logText().includes('quota_refunded requestId=')),
      ).toBe(true);
      expect(logText()).not.toContain(QUESTION);
      expect(logText()).not.toContain(student.userId);
      expect(logText()).not.toContain('127.0.0.1');
    });

    const failWithErrorEvent: FakeAiHandler = (_req, res) => {
      sseHeaders(res);
      res.end(sseFrame('error', { code: 'x', message: 'x', retryable: true }));
    };
    const failBeforeStream: FakeAiHandler = (_req, res) =>
      sendJson(res, 422, { code: 'x' });

    it.each([
      ['hangs', 'after an error event', failWithErrorEvent, 200],
      ['hangs', 'before the stream', failBeforeStream, 502],
      ['rejects', 'after an error event', failWithErrorEvent, 200],
      ['rejects', 'before the stream', failBeforeStream, 502],
    ])(
      'a refund that %s %s delays neither the response nor the lock',
      async (how, _when, failing, status) => {
        const answering = aiHandler;
        aiHandler = failing;
        await boot({ used: 4 });
        const updateOne = quotaModel.updateOne.getMockImplementation();
        let refunds = 0;
        quotaModel.updateOne.mockImplementation((filter, update, options) => {
          if (!update.$inc) return updateOne(filter, update, options);
          refunds++;
          return {
            exec: () =>
              how === 'hangs'
                ? new Promise(() => undefined)
                : Promise.reject(new Error('db down')),
          };
        });
        const first = await Promise.race([ask(), sleep(1000)]);
        expect(first && first.status).toBe(status);
        aiHandler = answering;
        const next = await ask();
        expect(next.status).toBe(200);
        expect(next.text).toContain('event: final');
        expect(refunds).toBe(1);
        expect(logText().split('quota_refund_failed')).toHaveLength(
          how === 'rejects' ? 2 : 1,
        );
      },
    );

    it.each([
      ['upstream_incomplete', true],
      ['upstream_timeout', false],
    ])('refunds on %s', async (code, closes) => {
      aiHandler = async (_req, res) => {
        sseHeaders(res);
        res.write(DELTA);
        if (closes) res.end();
      };
      await boot({ used: 4 });
      expect((await ask()).text).toContain(code);
      expectRefunded();
    });

    it('refunds when storing the answer fails', async () => {
      await boot({ used: 4 });
      messageModel.insertMany.mockRejectedValue(new Error('db down'));
      expect((await ask()).text).toContain('"code":"internal_error"');
      expectRefunded();
    });

    it('keeps the count when the session is deleted while answering', async () => {
      const release = holdAfterDelta();
      await boot({ used: 4 });
      const pending = ask();
      expect(await eventually(() => ai.requests.length === 1)).toBe(true);
      const deleted = await fetch(url('/chat/deleteChatSession'), {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Cookie: authCookie(student),
        },
        body: JSON.stringify({ chatSessionID: sessionId }),
      });
      expect(deleted.status).toBe(200);
      release();
      expect((await pending).text).toContain('"code":"internal_error"');
      expect(countOf(student)).toBe(5);
      expect(await eventually(() => logText().includes('quota='))).toBe(true);
      expect(logText()).toContain('quota=consumed');
    });

    it('keeps the count when the student aborts', async () => {
      holdAfterDelta();
      await boot({ used: 4 });
      const controller = new AbortController();
      const response = await fetch(
        url(`/chat/sessions/${sessionId}/messages/stream`),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: authCookie(student),
          },
          body: JSON.stringify({ question: QUESTION }),
          signal: controller.signal,
        },
      );
      await response.body!.getReader().read();
      controller.abort();
      expect(
        await eventually(() => logText().includes('outcome=aborted')),
      ).toBe(true);
      expect(logText()).toContain('quota=consumed');
      expect(countOf(student)).toBe(5);
    });
  });

  describe('IP limit', () => {
    it('limits requests per IP before checking auth', async () => {
      await boot({ ipLimit: 2 });
      expect((await ask()).status).toBe(200);
      expect((await ask()).status).toBe(200);
      for (const who of [null, student]) {
        const r = await ask({ who });
        expect(r.status).toBe(429);
        expect(r.json).toEqual(
          readContractJson('browser-contract/ip-rate-limited.json'),
        );
        expect(r.headers.get('retry-after')).toMatch(/^[1-9]\d*$/);
      }
      expect(countOf(student)).toBe(2);
      expect(logText()).not.toContain('127.0.0.1');
    });

    const askFrom = async (ips: string[]) => {
      const statuses: number[] = [];
      for (const ip of ips) {
        statuses.push(
          (await ask({ headers: { 'X-Forwarded-For': ip } })).status,
        );
      }
      return statuses;
    };
    const IPS = ['203.0.113.1', '203.0.113.2', '203.0.113.3'];

    it('ignores spoofed X-Forwarded-For by default', async () => {
      await boot({ ipLimit: 2 });
      expect(await askFrom(IPS)).toEqual([200, 200, 429]);
    });

    it('counts per forwarded IP behind a trusted proxy', async () => {
      await boot({ ipLimit: 2, env: { TRUST_PROXY_HOPS: '1' } });
      expect(await askFrom(IPS)).toEqual([200, 200, 200]);
    });

    it('other routes are not throttled', async () => {
      await boot({ ipLimit: 2 });
      for (let i = 0; i < 5; i++) {
        const r = await fetch(url('/chat/get-chat-sessions'), {
          headers: { Cookie: authCookie(student) },
        });
        expect(r.status).toBe(200);
      }
    });
  });

  describe('user limit', () => {
    it('two users behind one address have separate limits', async () => {
      await boot({ userLimit: 2 });
      expect((await ask()).status).toBe(200);
      expect((await ask()).status).toBe(200);
      const limited = await ask();
      expect(limited.status).toBe(429);
      expect(limited.json).toEqual({
        statusCode: 429,
        code: 'user_rate_limited',
        message: 'Bạn gửi câu hỏi quá nhanh, hãy đợi khoảng một phút.',
      });
      expect(limited.headers.get('retry-after')).toMatch(/^[1-9]\d*$/);
      // Lần bị chặn không tính vào số câu của ngày.
      expect(countOf(student)).toBe(2);
      expect(
        (await ask({ id: classmateSessionId, who: classmate })).status,
      ).toBe(200);
      expect(logText()).not.toContain(student.userId);
    });

    it('the ip guard ignores the user limit', async () => {
      await boot({ userLimit: 2 });
      for (let i = 0; i < 3; i++) {
        expect((await ask({ who: null })).status).toBe(401);
      }
    });
  });

  it('never forwards a browser modeOverride', async () => {
    await boot();
    const r = await ask({ extraBody: { modeOverride: 'full_context' } });
    expect(r.status).toBe(200);
    expect(ai.requests[0].json.modeOverride).toBeNull();
  });
});
