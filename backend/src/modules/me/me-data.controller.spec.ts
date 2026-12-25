import { HttpModule } from '@nestjs/axios';
import { INestApplication, Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  getConnectionToken,
  getModelToken,
  MongooseModule,
} from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { Connection } from 'mongoose';
import * as request from 'supertest';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG } from 'src/config/ai-service';
import {
  Assessment,
  AssessmentSchema,
} from 'src/model/schemas/assessment.schema';
import { ChatQuota, ChatQuotaSchema } from 'src/model/schemas/chatQuota.schema';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import {
  Escalation,
  EscalationSchema,
} from 'src/model/schemas/escalation.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import {
  Notification,
  NotificationSchema,
} from 'src/model/schemas/notification.schema';
import {
  PendingErasure,
  PendingErasureSchema,
} from 'src/model/schemas/pendingErasure.schema';
import {
  RefreshToken,
  RefreshTokenSchema,
} from 'src/model/schemas/refreshToken.schema';
import {
  ResetToken,
  ResetTokenSchema,
} from 'src/model/schemas/resetToken.schema';
import {
  SelfCheckQuota,
  SelfCheckQuotaSchema,
} from 'src/model/schemas/selfCheckQuota.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { Role, User, UserSchema } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import {
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { FakeFileStorage } from '../../../test/helpers/fake-file-storage';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { AiClientService } from '../ai/ai-client.service';
import { FileStorage } from '../storage/file-storage';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { AiErasureService } from './ai-erasure.service';
import { MeDataController } from './me-data.controller';
import { UserDataService } from './user-data.service';

const SCHEMAS = [
  { name: Assessment.name, schema: AssessmentSchema },
  { name: ChatQuota.name, schema: ChatQuotaSchema },
  { name: ChatSession.name, schema: ChatSessionSchema },
  { name: Escalation.name, schema: EscalationSchema },
  { name: Message.name, schema: MessageSchema },
  { name: Notification.name, schema: NotificationSchema },
  { name: PendingErasure.name, schema: PendingErasureSchema },
  { name: RefreshToken.name, schema: RefreshTokenSchema },
  { name: ResetToken.name, schema: ResetTokenSchema },
  { name: SelfCheckQuota.name, schema: SelfCheckQuotaSchema },
  { name: Submission.name, schema: SubmissionSchema },
  { name: User.name, schema: UserSchema },
];

const DELETED_OF_A = {
  chatSessions: 2,
  messages: 3,
  escalations: 1,
  notifications: 1,
  quotas: 2,
  tokens: 1,
  submissions: 2,
  assessments: 1,
  files: 3,
  account: 1,
};

// Còn lại sau khi A xoá: dữ liệu của B và bài tải hàng loạt.
const LEFT_AFTER_A = {
  Assessment: 2,
  ChatQuota: 1,
  ChatSession: 1,
  Escalation: 1,
  Message: 1,
  Notification: 1,
  PendingErasure: 0,
  RefreshToken: 1,
  ResetToken: 0,
  SelfCheckQuota: 1,
  Submission: 2,
  User: 3,
};

async function bootMeData(uri?: string) {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const ai = { down: false, rejects: '' };
  const server = await startFakeAiServer((req, res) => {
    if (ai.down) return sendJson(res, 503, {});
    if (ai.rejects && req.url.endsWith(ai.rejects)) {
      return sendJson(res, 422, {});
    }
    res.writeHead(204);
    res.end();
  });
  const storage = new FakeFileStorage();
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ ignoreEnvFile: true }),
      HttpModule,
      ...(uri
        ? [
            MongooseModule.forRoot(uri, { dbName: randomDbName() }),
            MongooseModule.forFeature(SCHEMAS),
          ]
        : []),
    ],
    controllers: [MeDataController],
    providers: [
      UserDataService,
      AiErasureService,
      AiClientService,
      JwtStrategy,
      { provide: FileStorage, useValue: storage },
      {
        provide: AI_SERVICE_CONFIG,
        useValue: {
          baseUrl: server.url,
          token: 'T'.repeat(40),
          requestTimeoutMs: 2000,
          userRefSecret: 'S'.repeat(32),
        },
      },
      ...(uri
        ? []
        : SCHEMAS.map(({ name }) => ({
            provide: getModelToken(name),
            useValue: fakeModel(),
          }))),
    ],
  }).compile();
  const connection = uri
    ? moduleRef.get<Connection>(getConnectionToken())
    : undefined;
  if (connection) {
    await Promise.all(Object.values(connection.models).map((m) => m.init()));
  }
  const app: INestApplication = moduleRef.createNestApplication();
  app.use(requestIdMiddleware);
  app.use(cookieParser());
  await listenLocal(app);
  const model = (entity: { name: string }): any =>
    moduleRef.get(getModelToken(entity.name));

  const person = (role: Role) => ({ userId: newId(), role });
  const a = person(Role.USER);
  const b = person(Role.USER);
  const lecturer = person(Role.LECTURE);
  const admin = person(Role.ADMIN);
  const assignmentId = newId();

  await model(User).insertMany(
    [a, b, lecturer, admin].map(({ userId, role }, i) => ({
      _id: userId,
      name: `Người ${i}`,
      username: `user${i}`,
      email: `user${i}@example.com`,
      password: 'x',
      gender: 'other',
      role,
    })),
  );
  const session = (userId: string) => ({
    _id: newId(),
    userId,
    courseId: newId(),
    title: 'Phiên',
    assignmentId,
  });
  const sessionsOfA = [session(a.userId), session(a.userId)];
  const sessionOfB = session(b.userId);
  await model(ChatSession).insertMany([...sessionsOfA, sessionOfB]);
  const message = (sessionId: string) => ({
    _id: newId(),
    sessionId,
    type: 'user',
    content: 'Câu hỏi',
  });
  const [first, second] = sessionsOfA.map(({ _id }) => _id);
  await model(Message).insertMany([
    message(first),
    message(first),
    message(second),
    message(sessionOfB._id),
  ]);
  await model(Escalation).insertMany(
    [first, sessionOfB._id].map((sessionId) => ({
      assignmentId,
      sessionId,
      messageId: newId(),
      question: 'Câu hỏi',
      botAnswer: 'Trả lời',
      botStatus: 'not_in_spec',
      reason: 'not_in_spec',
    })),
  );
  for (const { userId } of [a, b]) {
    await model(Notification).insertMany([
      { userId, kind: 'spec_updated', assignmentId, subjectId: newId() },
    ]);
    await model(ChatQuota).insertMany([{ userId, day: '2026-12-11' }]);
    await model(SelfCheckQuota).insertMany([{ userId, day: '2026-12-11' }]);
    await model(RefreshToken).insertMany([
      { userId, token: `token-${userId}`, expiresAt: new Date() },
    ]);
  }

  const submission = async (
    uploadedBy: string,
    fileCount: number,
    extra: object = {},
  ) => {
    const files = [];
    for (let i = 0; i < fileCount; i++) {
      const name = `f${i}.cpp`;
      const storageId = await storage.save(name, Buffer.from('x'), {});
      files.push({ name, size: 1, sha256: 'h', storageId });
    }
    const doc = {
      _id: newId(),
      assignmentId,
      mode: 'assessment',
      source: 'student',
      studentRef: `ref-${uploadedBy}`,
      uploadedBy,
      snapshot: {},
      snapshotHash: 'h',
      contentKey: 'k',
      files,
      ...extra,
    };
    await model(Submission).insertMany([doc]);
    return doc;
  };
  const assessmentOf = (doc: Awaited<ReturnType<typeof submission>>) => ({
    submissionId: doc._id,
    assignmentId,
    source: doc.source,
    studentRef: doc.studentRef,
    outcomeThreshold: 0.6,
    evidence: {},
    review: {},
    snapshotHash: 'h',
  });
  const selfCheck = await submission(a.userId, 2, { mode: 'self_check' });
  const graded = await submission(a.userId, 1);
  const ofB = await submission(b.userId, 1);
  const bulk = await submission(lecturer.userId, 1, {
    source: 'bulk',
    studentRef: 'SV-01',
    studentLabel: 'SV-01',
  });
  await model(Assessment).insertMany([graded, ofB, bulk].map(assessmentOf));

  return {
    ai,
    erasure: moduleRef.get(AiErasureService),
    server,
    storage,
    model,
    a,
    b,
    lecturer,
    admin,
    sessionsOfA,
    sessionOfB,
    selfCheck,
    graded,
    ofB,
    bulk,
    message,
    assessmentOf,
    erase: (who: { userId: string; role: Role } | null) => {
      const call = request(app.getHttpServer()).delete('/me/data');
      return who ? call.set('Cookie', authCookie(who)) : call;
    },
    // Số tài liệu còn lại của mỗi collection.
    counts: async () =>
      Object.fromEntries(
        await Promise.all(
          SCHEMAS.map(async (entity) => [
            entity.name,
            await model(entity).countDocuments({}),
          ]),
        ),
      ),
    close: async () => {
      try {
        await connection?.dropDatabase();
      } finally {
        await app.close();
        await server.close();
      }
    },
  };
}

type MeData = Awaited<ReturnType<typeof bootMeData>>;

describe('DELETE /me/data', () => {
  let ctx: MeData;
  let logs: string[];

  beforeEach(async () => {
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((line: string) => void logs.push(String(line)));
    }
    ctx = await bootMeData();
  });

  afterEach(async () => {
    await ctx?.close();
    jest.restoreAllMocks();
  });

  it('erases the account, answers with the counts and clears both cookies', async () => {
    const res = await ctx.erase(ctx.a).expect(200);
    expect(res.body).toEqual({ deleted: DELETED_OF_A, gradingJobs: 'erased' });
    const cookies = String(res.headers['set-cookie']);
    expect(cookies).toMatch(/accessToken=;/);
    expect(cookies).toMatch(/refreshToken=;/);
    const lines = logs.filter((line) => line.includes('me_data'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('requestId=');
    expect(logs.join()).not.toContain(ctx.a.userId);
  });

  it("erases only the caller's data", async () => {
    await ctx.erase(ctx.a).expect(200);
    expect(await ctx.counts()).toEqual(LEFT_AFTER_A);
    expect(ctx.model(User).docs.map(({ _id }) => _id)).toEqual([
      ctx.b.userId,
      ctx.lecturer.userId,
      ctx.admin.userId,
    ]);
    expect(ctx.model(ChatSession).docs[0]._id).toBe(ctx.sessionOfB._id);
    expect(ctx.model(Message).docs[0].sessionId).toBe(ctx.sessionOfB._id);
    expect(ctx.model(Submission).docs.map(({ _id }) => _id)).toEqual([
      ctx.ofB._id,
      ctx.bulk._id,
    ]);
    expect([...ctx.storage.files.keys()]).toEqual(
      [...ctx.ofB.files, ...ctx.bulk.files].map(({ storageId }) => storageId),
    );
  });

  it('keeps bulk submissions even when the caller uploaded them', async () => {
    // Giảng viên bị đổi vai về sinh viên: bài của lớp không phải bài của người này.
    ctx
      .model(Submission)
      .docs.find(({ _id }) => _id === ctx.bulk._id).uploadedBy = ctx.a.userId;
    const res = await ctx.erase(ctx.a).expect(200);
    expect(res.body.deleted).toEqual(DELETED_OF_A);
    expect(await ctx.counts()).toEqual(LEFT_AFTER_A);
  });

  it('gives 401 to a second call, clears both cookies and deletes nothing', async () => {
    const first = await ctx.erase(ctx.a).expect(200);
    SCHEMAS.forEach((entity) => ctx.model(entity).deleteMany.mockClear());
    const res = await ctx.erase(ctx.a).expect(401);
    expect(res.body).toEqual({
      statusCode: 401,
      code: 'account_gone',
      message: 'Tài khoản không còn tồn tại',
    });
    // Cùng tên và thuộc tính với lần xoá thành công (và `POST /auth/logout`).
    expect(res.headers['set-cookie']).toEqual(first.headers['set-cookie']);
    expect(res.headers['set-cookie']).toEqual([
      'accessToken=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'refreshToken=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ]);
    for (const entity of SCHEMAS) {
      expect(ctx.model(entity).deleteMany).not.toHaveBeenCalled();
    }
  });

  it('erasing removes the grading jobs', async () => {
    await ctx.erase(ctx.a).expect(200);
    expect(ctx.server.requests.map(({ method, url }) => [method, url])).toEqual(
      [ctx.selfCheck, ctx.graded].map(({ _id }) => [
        'DELETE',
        `/v1/assessments/${_id}`,
      ]),
    );
  });

  it('erasing works while ai-api is down', async () => {
    ctx.ai.down = true;
    const res = await ctx.erase(ctx.a).expect(200);
    expect(res.body).toEqual({ deleted: DELETED_OF_A, gradingJobs: 'pending' });
    expect(
      ctx.model(PendingErasure).docs.map(({ submissionId }) => submissionId),
    ).toEqual([ctx.selfCheck._id, ctx.graded._id]);
    expect(await ctx.counts()).toEqual({ ...LEFT_AFTER_A, PendingErasure: 2 });
  });

  it('marks the jobs again when a drain ran before the submissions were gone', async () => {
    const target = ctx.model(Submission);
    const original = target.deleteMany.getMockImplementation();
    target.deleteMany.mockImplementationOnce((filter: object) => ({
      exec: async () => {
        // Lượt xoá của người khác chạy xen vào, rồi ai-api tắt trước lượt của chính request này.
        expect(await ctx.erasure.drain('req-other')).toEqual({
          done: 2,
          left: 0,
        });
        ctx.ai.down = true;
        return original(filter).exec();
      },
    }));
    const res = await ctx.erase(ctx.a).expect(200);
    expect(res.body.gradingJobs).toBe('pending');
    const ids = [ctx.selfCheck._id, ctx.graded._id];
    expect(
      ctx.model(PendingErasure).docs.map(({ submissionId }) => submissionId),
    ).toEqual(ids);

    ctx.ai.down = false;
    ctx.server.requests.length = 0;
    await ctx.erasure.drain('req-later');
    expect(ctx.server.requests.map(({ method, url }) => [method, url])).toEqual(
      ids.map((id) => ['DELETE', `/v1/assessments/${id}`]),
    );
  });

  // Dấu của người khác, cũ hơn mọi dấu của A.
  const markOthers = async (count: number) => {
    const others = Array.from({ length: count }, () => newId());
    await ctx.model(PendingErasure).insertMany(
      others.map((submissionId) => ({
        submissionId,
        createdAt: new Date(0),
      })),
    );
    return others;
  };

  it("answers erased when only someone else's mark is left", async () => {
    const [other] = await markOthers(1);
    ctx.ai.rejects = other;
    const res = await ctx.erase(ctx.a).expect(200);
    expect(res.body.gradingJobs).toBe('erased');
    expect(
      ctx.model(PendingErasure).docs.map(({ submissionId }) => submissionId),
    ).toEqual([other]);
  });

  it("drains only the caller's marks, however many others are waiting", async () => {
    await markOthers(100);
    const res = await ctx.erase(ctx.a).expect(200);
    expect(res.body).toEqual({ deleted: DELETED_OF_A, gradingJobs: 'erased' });
    const ids = [ctx.selfCheck._id, ctx.graded._id];
    expect(ctx.server.requests.map(({ url }) => url)).toEqual(
      ids.map((id) => `/v1/assessments/${id}`),
    );
    expect(ctx.model(PendingErasure).docs).toHaveLength(100);
    for (const id of ids) {
      expect(res.text).not.toContain(id);
      expect(logs.join()).not.toContain(id);
    }
  });

  it('answers 200 pending when the drain itself fails', async () => {
    ctx.model(PendingErasure).find.mockImplementationOnce(() => {
      throw new Error('mongo down');
    });
    const res = await ctx.erase(ctx.a).expect(200);
    expect(res.body.gradingJobs).toBe('pending');
    expect(String(res.headers['set-cookie'])).toMatch(/accessToken=;/);
  });

  // Chèn thêm tài liệu ngay sau khi `entity` bị xoá, như một request đang bay.
  const insertAfterDelete = (
    entity: { name: string },
    insert: () => Promise<unknown>,
  ) => {
    const target = ctx.model(entity);
    const original = target.deleteMany.getMockImplementation();
    target.deleteMany.mockImplementationOnce((filter: object) => {
      const result = original(filter);
      return { exec: () => insert().then(() => result.exec()) };
    });
  };

  it('an assessment created during the erase does not stay', async () => {
    insertAfterDelete(Submission, () =>
      ctx.model(Assessment).insertMany([ctx.assessmentOf(ctx.graded)]),
    );
    await ctx.erase(ctx.a).expect(200);
    expect(await ctx.counts()).toEqual(LEFT_AFTER_A);
  });

  it('an answer saved during the erase does not stay', async () => {
    insertAfterDelete(ChatSession, () =>
      ctx.model(Message).insertMany([ctx.message(ctx.sessionsOfA[0]._id)]),
    );
    await ctx.erase(ctx.a).expect(200);
    expect(await ctx.counts()).toEqual(LEFT_AFTER_A);
  });

  it('retry after a partial failure finishes the erase', async () => {
    ctx.model(Message).deleteMany.mockImplementationOnce(() => {
      throw new Error('mongo down');
    });
    await ctx.erase(ctx.a).expect(500);
    expect(await ctx.counts()).toMatchObject({ User: 4, ChatSession: 3 });

    await ctx.erase(ctx.a).expect(200);
    expect(await ctx.counts()).toEqual(LEFT_AFTER_A);
  });

  it.each(['lecturer', 'admin'] as const)(
    'refuses a %s with role_not_supported',
    async (name) => {
      const before = await ctx.counts();
      const res = await ctx.erase(ctx[name]).expect(403);
      expect(res.body).toEqual({
        statusCode: 403,
        code: 'role_not_supported',
        message: expect.any(String),
      });
      expect(await ctx.counts()).toEqual(before);
    },
  );

  it('requires a cookie, and that 401 does not say the account is gone', async () => {
    const res = await ctx.erase(null).expect(401);
    expect(res.body).not.toHaveProperty('code');
  });
});

describeMongo('DELETE /me/data (MongoDB)', (uri) => {
  it("finds and deletes only the caller's real documents", async () => {
    const ctx = await bootMeData(uri);
    try {
      const res = await ctx.erase(ctx.a).expect(200);
      expect(res.body).toEqual({
        deleted: DELETED_OF_A,
        gradingJobs: 'erased',
      });
      expect(await ctx.counts()).toEqual(LEFT_AFTER_A);
      expect(ctx.storage.files.size).toBe(2);
    } finally {
      await ctx.close();
    }
  });
});
