import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { AI_SERVICE_CONFIG } from 'src/config/ai-service';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { AiClientService } from '../ai/ai-client.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { MessageActionsService } from './message-actions.service';
import { MessageController } from './message.controller';

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

const VIEW_KEYS = [
  'createdAt',
  'id',
  'messageId',
  'reason',
  'resolvedAt',
  'status',
];

describe('Escalating an answer (HTTP)', () => {
  let app: INestApplication;
  let escalations: any;

  const owner = { userId: newId(), role: Role.USER };
  const stranger = { userId: newId(), role: Role.USER };
  const assignmentId = newId();
  const sessionId = newId();
  const otherSessionId = newId();
  const strangerSessionId = newId();
  const legacySessionId = newId();

  // Id tăng dần theo thứ tự tạo, như `insertMany` của ChatStreamService.
  const pair = (session: string, n: number, extra: object) => [
    {
      _id: newId(),
      sessionId: session,
      type: 'user',
      content: `Câu hỏi ${n}`,
    },
    {
      _id: newId(),
      sessionId: session,
      type: 'assistant',
      content: `Trả lời ${n}`,
      ...extra,
    },
  ];
  const turns = [
    pair(sessionId, 1, { status: 'answered' }),
    pair(sessionId, 2, { status: 'not_in_spec' }),
    pair(sessionId, 3, { status: 'low_confidence' }),
    pair(sessionId, 4, {}),
    pair(otherSessionId, 5, { status: 'not_in_spec' }),
  ];
  const idOf = (n: number) => turns[n - 1][1]._id;

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    escalations = fakeModel();
    const session = (_id: string, userId: string, extra: object = {}) => ({
      _id,
      userId,
      assignmentId,
      ...extra,
    });
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [MessageController],
      providers: [
        MessageActionsService,
        JwtStrategy,
        { provide: AiClientService, useValue: {} },
        {
          provide: AI_SERVICE_CONFIG,
          useValue: { userRefSecret: 'S'.repeat(32) },
        },
        {
          provide: getModelToken(Message.name),
          useValue: fakeModel(turns.flat().map((m) => ({ ...m }))),
        },
        {
          provide: getModelToken(ChatSession.name),
          useValue: fakeModel([
            session(sessionId, owner.userId),
            session(otherSessionId, owner.userId),
            session(strangerSessionId, stranger.userId),
            session(legacySessionId, owner.userId, { assignmentId: undefined }),
          ]),
        },
        { provide: getModelToken(Escalation.name), useValue: escalations },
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
  });

  const call = async (
    method: string,
    path: string,
    who: { userId: string; role: Role } | null = owner,
  ) => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: who ? { Cookie: authCookie(who) } : {},
    });
    return { status: response.status, json: await response.json() };
  };
  const escalate = (id: string, who?: { userId: string; role: Role } | null) =>
    call('POST', `/messages/${id}/escalate`, who);

  it('captures the question before the answer and the answer itself', async () => {
    const r = await escalate(idOf(2));
    expect(r.status).toBe(201);
    expect(Object.keys(r.json).sort()).toEqual(VIEW_KEYS);
    expect(r.json).toMatchObject({
      messageId: idOf(2),
      reason: 'not_in_spec',
      status: 'open',
      resolvedAt: null,
    });
    expect(escalations.docs).toHaveLength(1);
    expect(escalations.docs[0]).toMatchObject({
      assignmentId,
      sessionId,
      messageId: idOf(2),
      question: 'Câu hỏi 2',
      botAnswer: 'Trả lời 2',
      botStatus: 'not_in_spec',
      status: 'open',
    });
    expect(escalations.docs[0]).not.toHaveProperty('userId');
    expect(JSON.stringify(escalations.docs[0])).not.toContain(owner.userId);
  });

  it('answers 200 with the same escalation the second time', async () => {
    const first = await escalate(idOf(2));
    const second = await escalate(idOf(2));
    expect(second.status).toBe(200);
    expect(second.json).toEqual(first.json);
    expect(escalations.docs).toHaveLength(1);
  });

  it('derives the reason from the answer status', async () => {
    expect((await escalate(idOf(1))).json.reason).toBe('student_flagged');
    expect((await escalate(idOf(3))).json.reason).toBe('low_confidence');
  });

  it('gives 404 for another user and malformed ids, 409 for messages that are not v2 answers', async () => {
    for (const r of [
      await escalate(idOf(2), stranger),
      await escalate('abc'),
    ]) {
      expect(r.status).toBe(404);
      expect(r.json).toEqual(err(404, 'message_not_found'));
    }
    for (const id of [turns[0][0]._id, idOf(4)]) {
      const r = await escalate(id);
      expect(r.status).toBe(409);
      expect(r.json).toEqual(err(409, 'message_not_escalatable'));
    }
    expect(escalations.docs).toHaveLength(0);
  });

  it('lists only the escalations of the session', async () => {
    await escalate(idOf(1));
    await escalate(idOf(2));
    await escalate(idOf(5));
    const r = await call('GET', `/chat/sessions/${sessionId}/escalations`);
    expect(r.status).toBe(200);
    expect(r.json.map((e: any) => e.messageId).sort()).toEqual(
      [idOf(1), idOf(2)].sort(),
    );
    for (const view of r.json) {
      expect(Object.keys(view).sort()).toEqual(VIEW_KEYS);
    }
    const empty = await call(
      'GET',
      `/chat/sessions/${legacySessionId}/escalations`,
    );
    expect(empty.json).toEqual([]);
  });

  it('gives the default 404 for the session of another user or a malformed id', async () => {
    for (const id of [strangerSessionId, newId(), 'abc']) {
      const r = await call('GET', `/chat/sessions/${id}/escalations`);
      expect(r.status).toBe(404);
      expect(r.json).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'Chat session not found',
      });
    }
  });

  it('requires a cookie', async () => {
    expect((await escalate(idOf(2), null)).status).toBe(401);
    expect(
      (await call('GET', `/chat/sessions/${sessionId}/escalations`, null))
        .status,
    ).toBe(401);
  });
});
