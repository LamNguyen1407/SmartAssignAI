import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { CacheAnswer } from 'src/model/schemas/cacheAnswer.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Metadata } from 'src/model/schemas/metadata.schema';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { AssignmentAccess } from '../assignment/assignment-access';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { ChatController } from './chat.controller';
import { ChatStreamService } from './chat-stream.service';
import { ChatService, NEW_SESSION_TITLE } from './chat.service';

describe('Chat sessions for an assignment (HTTP)', () => {
  let app: INestApplication;
  let sessionModel: any;
  const courseId = newId();
  const student = { userId: newId(), role: Role.USER };
  const openId = newId();
  const draftId = newId();
  const brokenId = newId();
  const oldSessionId = newId();

  const assignment = (_id: string, extra: object = {}) => ({
    _id,
    courseId,
    semester: 'HK251',
    index: 1,
    title: 'Bài A',
    status: 'open',
    lecturerIds: [],
    protectedIdentifiers: [],
    currentSpecId: newId(),
    ...extra,
  });

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    // ChatService (code cũ) dựng client Groq và đọc tên model khi khởi tạo; không gọi mạng.
    process.env.GROQ_API_KEY = 'test-key';
    process.env.GROQ_MODEL_LARGE = 'groq-large-test';
    process.env.GROQ_MODEL_SMALL = 'groq-small-test';
    process.env.GEMINI_MODEL_LIGHT = 'gemini-light-test';
    process.env.GEMINI_MODEL_ANSWER = 'gemini-answer-test';
    sessionModel = fakeModel([
      { _id: oldSessionId, userId: student.userId, courseId, title: 'Cũ' },
    ]);
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [ChatController],
      providers: [
        ChatService,
        AssignmentAccess,
        { provide: ChatStreamService, useValue: {} },
        JwtStrategy,
        { provide: HttpService, useValue: {} },
        {
          provide: getModelToken(Assignment.name),
          useValue: fakeModel([
            assignment(openId),
            assignment(draftId, { status: 'draft' }),
            assignment(brokenId, { currentSpecId: null }),
          ]),
        },
        { provide: getModelToken(ChatSession.name), useValue: sessionModel },
        { provide: getModelToken(Metadata.name), useValue: fakeModel() },
        { provide: getModelToken(DocumentFile.name), useValue: fakeModel() },
        { provide: getModelToken(Message.name), useValue: fakeModel() },
        { provide: getModelToken(CacheAnswer.name), useValue: fakeModel() },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app?.close();
  });

  const as = () => authCookie(student);
  const create = (assignmentId: unknown) =>
    request(app.getHttpServer())
      .post('/chat/sessions')
      .set('Cookie', as())
      .send({ assignmentId });

  it('creates a session with the placeholder title, the assignment course and id', async () => {
    const res = await create(openId).expect(201);
    expect(res.body.message).toEqual(expect.any(String));
    expect(res.body.data).toMatchObject({
      title: NEW_SESSION_TITLE,
      courseId,
      assignmentId: openId,
      userId: student.userId,
    });
    expect(NEW_SESSION_TITLE).toBe('Cuộc hội thoại mới');
    expect(sessionModel.docs).toHaveLength(2);
  });

  it('hides a draft assignment from a student with 404', async () => {
    await create(draftId).expect(404);
    expect(sessionModel.docs).toHaveLength(1);
  });

  it('gives 409 assignment_unavailable for an open assignment without a current spec', async () => {
    const res = await create(brokenId).expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'assignment_unavailable',
      message: expect.any(String),
    });
  });

  it('gives 404 for an unknown assignment and 400 for a malformed id', async () => {
    await create(newId()).expect(404);
    await create('not-an-id').expect(400);
    await create(undefined).expect(400);
  });

  it('requires a cookie', async () => {
    await request(app.getHttpServer())
      .post('/chat/sessions')
      .send({ assignmentId: openId })
      .expect(401);
  });

  it('lists legacy and new sessions together', async () => {
    await create(openId).expect(201);
    const res = await request(app.getHttpServer())
      .get('/chat/get-chat-sessions')
      .set('Cookie', as())
      .expect(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.some((s: any) => s.assignmentId === undefined)).toBe(
      true,
    );
  });

  it('populates assignmentId with title and status for list and by-id reads', async () => {
    const populated = {
      path: 'assignmentId',
      model: 'Assignment',
      select: 'title status',
    };
    await request(app.getHttpServer())
      .get('/chat/get-chat-sessions')
      .set('Cookie', as())
      .expect(200);
    await request(app.getHttpServer())
      .get(`/chat/get-session-by-id/${oldSessionId}`)
      .set('Cookie', as())
      .expect(200);
    const queries = sessionModel.find.mock.results
      .concat(sessionModel.findById.mock.results)
      .map((r: any) => r.value);
    const populateArgs = queries.flatMap((q: any) =>
      q.populate.mock.calls.map((c: any[]) => c[0]),
    );
    expect(populateArgs).toEqual(
      expect.arrayContaining([
        populated,
        { path: 'courseId', model: 'Course', select: 'name' },
      ]),
    );
    expect(
      populateArgs.filter((a: any) => a.path === 'assignmentId'),
    ).toHaveLength(2);
  });
});
