import { HttpModule } from '@nestjs/axios';
import {
  INestApplication,
  ModuleMetadata,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  getConnectionToken,
  getModelToken,
  MongooseModule,
} from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { Connection } from 'mongoose';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import {
  Assessment,
  AssessmentSchema,
} from 'src/model/schemas/assessment.schema';
import {
  Assignment,
  AssignmentSchema,
} from 'src/model/schemas/assignment.schema';
import {
  ChatSession,
  ChatSessionSchema,
} from 'src/model/schemas/chatSession.schema';
import { Course, CourseSchema } from 'src/model/schemas/course.schema';
import { Criterion, CriterionSchema } from 'src/model/schemas/criterion.schema';
import {
  DocumentFile,
  DocumentFileSchema,
} from 'src/model/schemas/document.schema';
import {
  Escalation,
  EscalationSchema,
} from 'src/model/schemas/escalation.schema';
import { FaqEntry, FaqEntrySchema } from 'src/model/schemas/faqEntry.schema';
import {
  ImprovementDraft,
  ImprovementDraftSchema,
} from 'src/model/schemas/improvementDraft.schema';
import { Message, MessageSchema } from 'src/model/schemas/message.schema';
import {
  Notification,
  NotificationSchema,
} from 'src/model/schemas/notification.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { Role, User, UserSchema } from 'src/model/schemas/user.schema';
import { AiClientService } from 'src/modules/ai/ai-client.service';
import { JobView } from 'src/modules/ai/ai-contract';
import { AssignmentAccess } from 'src/modules/assignment/assignment-access';
import {
  ConsentService,
  LLM_CONSENT_VERSION,
} from 'src/modules/me/consent.service';
import { JwtStrategy } from 'src/modules/strategies/jwt.strategy';
import { authCookie, listenLocal, TEST_JWT_SECRET } from './auth';
import {
  FakeAiHandler,
  RecordedRequest,
  sendJson,
  startFakeAiServer,
} from './fake-ai-server';
import { fakeModel, newId } from './fake-model';
import { randomDbName } from './mongo-test';

export const REQUEST_ID = 'test-req-0001';

export interface TestUser {
  userId: string;
  role: Role;
}

const SCHEMAS = [
  { name: Assessment.name, schema: AssessmentSchema },
  { name: Assignment.name, schema: AssignmentSchema },
  { name: ChatSession.name, schema: ChatSessionSchema },
  { name: Course.name, schema: CourseSchema },
  { name: Criterion.name, schema: CriterionSchema },
  { name: DocumentFile.name, schema: DocumentFileSchema },
  { name: Escalation.name, schema: EscalationSchema },
  { name: FaqEntry.name, schema: FaqEntrySchema },
  { name: ImprovementDraft.name, schema: ImprovementDraftSchema },
  { name: Message.name, schema: MessageSchema },
  { name: Notification.name, schema: NotificationSchema },
  { name: Submission.name, schema: SubmissionSchema },
  { name: User.name, schema: UserSchema },
];

// ai-api giả giữ luật của K16: một documentId một job; việc nào cũng có thể bị tắt.
function fakeAi() {
  const jobIds = new Map<string, string>();
  const state = {
    // Trả false để dùng câu trả lời mặc định.
    intercept: undefined as
      | ((
          req: RecordedRequest,
          res: Parameters<FakeAiHandler>[1],
        ) => boolean | Promise<boolean>)
      | undefined,
    jobs: new Map<string, JobView>(),
    jobIdOf: (documentId: string) => jobIds.get(documentId),
  };
  const handler: FakeAiHandler = async (req, res) => {
    if (await state.intercept?.(req, res)) return;
    if (req.url === '/v1/ingestions') {
      const { documentId } = req.json;
      if (!jobIds.has(documentId)) jobIds.set(documentId, newId());
      return sendJson(res, 202, { jobId: jobIds.get(documentId) });
    }
    if (req.url === '/v1/jobs/query') {
      return sendJson(res, 200, {
        jobs: req.json.ids
          .map((id: string) => state.jobs.get(id))
          .filter(Boolean),
      });
    }
    res.writeHead(204);
    res.end();
  };
  return { state, handler };
}

// App HTTP của vòng giảng viên (FAQ, câu chuyển, thông báo) với ai-api giả, trên model
// giả hoặc trên MongoDB thật khi có `uri`. Dùng chung cho các spec của M3.
export async function bootLecturerLoop(
  parts: Required<Pick<ModuleMetadata, 'controllers' | 'providers'>>,
  uri?: string,
  overrides: Partial<AiServiceConfig> = {},
) {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const { state: ai, handler } = fakeAi();
  const server = await startFakeAiServer(handler);
  const config: AiServiceConfig = {
    baseUrl: server.url,
    token: 'T'.repeat(40),
    requestTimeoutMs: 2000,
    streamIdleTimeoutMs: 1000,
    draftTimeoutMs: 2000,
    specMaxBytes: 1024,
    chatMaxCodeLines: 10,
    chatHistoryMaxMessages: 40,
    userRefSecret: 'S'.repeat(32),
    ...overrides,
  };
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
    controllers: parts.controllers,
    providers: [
      ...parts.providers,
      AiClientService,
      AssignmentAccess,
      ConsentService,
      JwtStrategy,
      { provide: AI_SERVICE_CONFIG, useValue: config },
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
  // Unique index phải có trước lần ghi đầu.
  if (connection) {
    await Promise.all(Object.values(connection.models).map((m) => m.init()));
  }
  const app: INestApplication = moduleRef.createNestApplication();
  app.use(requestIdMiddleware);
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe());
  await listenLocal(app);

  const model = (entity: { name: string }): any =>
    moduleRef.get(getModelToken(entity.name));

  const call = async (
    who: TestUser | null,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: any; text: string }> => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        'X-Request-Id': REQUEST_ID,
        ...(who ? { Cookie: authCookie(who) } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, json: text && JSON.parse(text), text };
  };

  return {
    app,
    ai,
    model,
    call,
    get: <T>(type: new (...args: any[]) => T): T => moduleRef.get(type),
    // Mọi lời gọi ai-api theo thứ tự, trừ hỏi trạng thái job.
    aiCalls: () =>
      server.requests
        .filter((r) => r.url !== '/v1/jobs/query')
        .map((r) =>
          r.method === 'DELETE'
            ? `DELETE ${r.url.split('/').pop()}`
            : `POST ${r.json.documentId}`,
        ),
    ingestions: () =>
      server.requests
        .filter((r) => r.url === '/v1/ingestions')
        .map((r) => r.json),
    clearAiCalls: () => void server.requests.splice(0),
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

export type LecturerLoop = Awaited<ReturnType<typeof bootLecturerLoop>>;

// Hai bài `open` có đề hiện hành. Bài A do hai giảng viên dạy, `lecturerIds` còn giữ id
// của một người đã đổi vai thành sinh viên; bài B của giảng viên khác.
export async function seedLecturerLoop(loop: LecturerLoop) {
  const user = (role: Role): TestUser => ({ userId: newId(), role });
  const users = {
    lecturer: user(Role.LECTURE),
    colleague: user(Role.LECTURE),
    outsider: user(Role.LECTURE),
    demoted: user(Role.USER),
    student: user(Role.USER),
    admin: user(Role.ADMIN),
  };
  const courseId = newId();
  const assignmentA = newId();
  const assignmentB = newId();
  const specA = newId();
  const specB = newId();

  await loop
    .model(Course)
    .insertMany([{ _id: courseId, id: 'CO1', name: 'Môn A' }]);
  await loop.model(User).insertMany(
    Object.entries(users).map(([name, u]) => ({
      _id: u.userId,
      name,
      username: name,
      email: `${name}@example.com`,
      password: 'x',
      gender: 'other',
      role: u.role,
      llmConsentAt: new Date(),
      llmConsentVersion: LLM_CONSENT_VERSION,
    })),
  );
  const assignment = (
    _id: string,
    index: number,
    title: string,
    lecturers: TestUser[],
    currentSpecId: string,
  ) => ({
    _id,
    courseId,
    semester: 'HK251',
    index,
    title,
    status: 'open',
    lecturerIds: lecturers.map((l) => l.userId),
    protectedIdentifiers: [],
    currentSpecId,
    specVersionSeq: 3,
    faqSeq: 0,
  });
  await loop
    .model(Assignment)
    .insertMany([
      assignment(
        assignmentA,
        1,
        'Bài A',
        [users.lecturer, users.colleague, users.demoted],
        specA,
      ),
      assignment(assignmentB, 2, 'Bài B', [users.outsider], specB),
    ]);
  const spec = (_id: string, assignmentId: string) => ({
    _id,
    assignmentId,
    courseId,
    kind: 'spec',
    version: 2,
    format: 'md',
    filename: 'a.md',
    mimetype: 'text/markdown',
    size: 1,
    userId: users.lecturer.userId,
    ingestStatus: 'ready',
  });
  await loop
    .model(DocumentFile)
    .insertMany([spec(specA, assignmentA), spec(specB, assignmentB)]);
  return { ...users, courseId, assignmentA, assignmentB, specA, specB };
}

export type LecturerLoopSeed = Awaited<ReturnType<typeof seedLecturerLoop>>;

// Một câu chuyển `open` của `seed.student`, mỗi câu một phiên riêng.
export async function seedEscalation(
  loop: LecturerLoop,
  seed: LecturerLoopSeed,
  extra: Record<string, unknown> = {},
) {
  const assignmentId = (extra.assignmentId as string) ?? seed.assignmentA;
  const ids = { id: newId(), sessionId: newId(), messageId: newId() };
  await loop.model(ChatSession).insertMany([
    {
      _id: ids.sessionId,
      userId: seed.student.userId,
      courseId: seed.courseId,
      title: 'Phiên',
      assignmentId,
    },
  ]);
  await loop.model(Escalation).insertMany([
    {
      _id: ids.id,
      assignmentId,
      sessionId: ids.sessionId,
      messageId: ids.messageId,
      question: 'Có được phúc khảo không?',
      botAnswer: 'Đề không quy định.',
      botStatus: 'not_in_spec',
      reason: 'not_in_spec',
      status: 'open',
      ...extra,
    },
  ]);
  return ids;
}

// Giả tiến trình chết: lần gọi kế tiếp của `method` ném `Error('crash')`, các lần sau
// chạy thật. Hàm trả về cho biết lỗi đã xảy ra chưa.
export function crashOnce(
  target: any,
  method: string,
  when: (...args: any[]) => boolean = () => true,
): () => boolean {
  const original = target[method].bind(target);
  let crashed = false;
  jest.spyOn(target, method).mockImplementation((...args: any[]) => {
    if (!crashed && when(...args)) {
      crashed = true;
      throw new Error('crash');
    }
    return original(...args);
  });
  return () => crashed;
}

// Chết ngay trước lần `updateOne` ghi `field`.
export const crashOnSet = (model: any, field: string) =>
  crashOnce(model, 'updateOne', (_filter, update) => field in update.$set);
