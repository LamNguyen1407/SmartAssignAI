import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { Connection } from 'mongoose';
import * as request from 'supertest';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { SubmissionModule } from './submission.module';

const SUCCEEDED = readContractJson('ai-contract/job-assessment-succeeded.json');

// Module thật với Mongoose và GridFS thật: nối dây, giới hạn upload, một vòng nộp - đọc - liệt kê.
describeMongo('SubmissionModule (MongoDB)', (uri) => {
  const savedEnv = process.env;
  let app: INestApplication;
  let connection: Connection;
  let ai: Awaited<ReturnType<typeof startFakeAiServer>>;

  beforeAll(async () => {
    let submissionId: string;
    ai = await startFakeAiServer((req, res) => {
      if (req.url === '/v1/assessments') {
        submissionId = req.json.submissionId;
        return sendJson(res, 202, { jobId: SUCCEEDED.jobId });
      }
      return sendJson(res, 200, { jobs: [{ ...SUCCEEDED, submissionId }] });
    });
    process.env = {
      ...savedEnv,
      JWT_SECRET: TEST_JWT_SECRET,
      AI_SERVICE_URL: ai.url,
      AI_SERVICE_TOKEN: 'T'.repeat(32),
      USER_REF_SECRET: 'S'.repeat(32),
      STUDENT_REF_SECRET: 'R'.repeat(32),
      SUBMIT_FILE_MAX_BYTES: '1024',
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        MongooseModule.forRoot(uri, { dbName: randomDbName() }),
        SubmissionModule,
      ],
      providers: [JwtStrategy],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  }, 30000);

  afterAll(async () => {
    process.env = savedEnv;
    try {
      // Đợi dựng index xong, nếu không index tạo sau khi drop làm database sống lại.
      await Promise.all(
        Object.values(connection?.models ?? {}).map((m) => m.init()),
      );
      await connection?.dropDatabase();
    } finally {
      await app?.close();
      await ai?.close();
    }
  });

  it('submits, reads and lists through the real module', async () => {
    const student = { userId: newId(), role: Role.USER };
    await connection.model(User.name).insertMany([
      {
        _id: student.userId,
        name: 'Sinh viên',
        username: 'sv',
        email: 'sv@example.invalid',
        password: 'x',
        gender: 'other',
      },
    ]);
    const assignment = await connection.model(Assignment.name).create({
      courseId: newId(),
      semester: 'HK251',
      index: 1,
      title: 'Bài A',
      status: 'open',
      compileCommand: 'g++ -o a a.cpp',
      submitFiles: ['a.cpp'],
    });
    const http = () => request(app.getHttpServer());
    const base = `/assignments/${assignment._id}/submissions`;
    const submit = (bytes: number) =>
      http()
        .post(base)
        .set('Cookie', authCookie(student))
        .field('mode', 'self_check')
        .attach('files', Buffer.alloc(bytes, 'x'), 'a.cpp');

    await submit(1025).expect(413);
    const { body: created } = await submit(1024).expect(201);
    expect(created).toMatchObject({ status: 'queued', reused: false });
    expect(created.createdAt).toMatch(/^\d{4}-.*\.\d{3}Z$/);
    const files = await connection
      .collection('documents.files')
      .find({ 'metadata.kind': 'submission' })
      .toArray();
    expect(files.map((f) => String(f._id))).toEqual([
      ai.requests[0].json.files[0].storageId,
    ]);

    const list = async () =>
      (
        await http()
          .get(`${base}?mode=self_check&mine=true`)
          .set('Cookie', authCookie(student))
          .expect(200)
      ).body;
    const item = {
      id: created.id,
      mode: 'self_check',
      source: 'student',
      status: 'done',
      stage: 'done',
      files: [{ name: 'a.cpp' }],
      summary: SUCCEEDED.result.summary,
      errorCode: null,
      createdAt: created.createdAt,
    };
    expect(await list()).toEqual([item]);

    const { body: view } = await http()
      .get(`/submissions/${created.id}`)
      .set('Cookie', authCookie(student))
      .expect(200);
    expect(view).toEqual({
      ...created,
      status: 'done',
      stage: 'done',
      checkResult: SUCCEEDED.result,
      updatedAt: expect.any(String),
    });
    await submit(1024).expect(200);
    const { body: quota } = await http()
      .get('/self-check/quota')
      .set('Cookie', authCookie(student))
      .expect(200);
    expect(quota).toMatchObject({ used: 1, limit: 10, remaining: 9 });
  });
});
