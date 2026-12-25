import { INestApplication, Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { Connection } from 'mongoose';
import * as request from 'supertest';
import { MulterErrorFilter } from 'src/common/multer-error.filter';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Role } from 'src/model/schemas/user.schema';
import { bootAssessmentApp, Who } from '../../../test/helpers/assessment-app';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { newId } from '../../../test/helpers/fake-model';
import { makeZip } from '../../../test/helpers/make-zip';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { BulkModule } from './bulk.module';

const FIRST = '0000001_Sinh_Vien_Mau';
const CLASS = makeZip({
  [`${FIRST}/charging.cpp`]: 'int a;',
  'sv-02/charging.cpp': 'int b;',
});

describe('POST /assignments/:id/submissions/bulk', () => {
  let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;

  const post = (who: Who | null, id = ctx.assignmentId) => {
    const test = request(ctx.app.getHttpServer()).post(
      `/assignments/${id}/submissions/bulk`,
    );
    return who ? test.set('Cookie', authCookie(who)) : test;
  };
  const upload = (who: Who | null = ctx.lecturer, zip = CLASS) =>
    post(who).attach('file', zip, 'lop.zip');
  const expectNothingStored = () => {
    expect(ctx.submissionModel.docs).toHaveLength(0);
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(0);
  };

  beforeEach(async () => {
    for (const level of ['error', 'warn', 'log'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
    ctx = await bootAssessmentApp({}, { uploadLimits: {} });
  });
  afterEach(async () => {
    await ctx.close();
    jest.restoreAllMocks();
  });

  it('lets the lecturer and the admin upload a class and see its folder names', async () => {
    const res = await upload().expect(201);
    expect(res.body).toEqual({
      created: 2,
      reused: 0,
      skipped: [],
      submissionIds: [expect.any(String), expect.any(String)],
    });
    const { body: bulk } = await ctx
      .list(ctx.lecturer, '&source=bulk')
      .expect(200);
    expect(
      bulk.map((item: any) => [item.id, item.source, item.studentLabel]).sort(),
    ).toEqual(
      [
        [res.body.submissionIds[0], 'bulk', FIRST],
        [res.body.submissionIds[1], 'bulk', 'sv-02'],
      ].sort(),
    );
    const { body: own } = await ctx
      .list(ctx.lecturer, '&source=student')
      .expect(200);
    expect(own).toEqual([]);

    const again = await upload(ctx.admin).expect(201);
    expect(again.body).toEqual({ ...res.body, created: 0, reused: 2 });
  });

  it('never releases an assessment of a class upload', async () => {
    const { body } = await upload().expect(201);
    const [id] = body.submissionIds;
    await ctx.reportJob(id);
    const view = await ctx.get(`/submissions/${id}`, ctx.lecturer).expect(200);
    const url = `/assessments/${view.body.assessmentId}`;
    const reviewed = await ctx
      .post(`${url}/review`, { revision: 0 }, ctx.lecturer)
      .expect(200);
    const { revision } = reviewed.body;
    const res = await ctx
      .post(`${url}/release`, { revision }, ctx.lecturer)
      .expect(409);
    expect(res.body.code).toBe('bulk_not_releasable');
  });

  it.each([
    ['true', true],
    ['1', false],
    ['false', false],
    [null, false],
  ])('sends llmReviewAllowed=%s as %s', async (value, allowed) => {
    const test = upload();
    await (
      value === null ? test : test.field('llmReviewAllowed', value)
    ).expect(201);
    expect(
      ctx.requestsTo('/v1/assessments').map((r) => r.json.llmReviewAllowed),
    ).toEqual([allowed, allowed]);
  });

  it('is only for who manages the assignment', async () => {
    for (const who of [ctx.student, ctx.demoted, ctx.otherLecturer]) {
      await upload(who).expect(403);
    }
    await upload(null).expect(401);
    await post(ctx.lecturer, newId()).attach('file', CLASS, 'z').expect(404);
    expectNothingStored();
  });

  it('shows nothing of the class to students, nor to an uploader who lost the role', async () => {
    const { body } = await upload().expect(201);
    const [id] = body.submissionIds;
    const former = { ...ctx.lecturer, role: Role.USER };
    for (const who of [ctx.student, former]) {
      await ctx.get(`/submissions/${id}`, who).expect(404);
      await ctx.get(`/submissions/${id}/files/0`, who).expect(404);
      for (const query of ['', '&source=bulk', '&mine=true']) {
        expect((await ctx.list(who, query).expect(200)).body).toEqual([]);
      }
    }
    await ctx.get(`/submissions/${id}/files/0`, ctx.lecturer).expect(200);
  });

  it.each<[string, Buffer]>([
    ['invalid_zip', Buffer.from('not a zip')],
    ['invalid_zip', makeZip({ 'a/charging.cpp': 'x', '../b': 'x' })],
    ['no_student_folders', makeZip({ 'charging.cpp': 'x' })],
    [
      'zip_limits_exceeded',
      makeZip(
        { 'a/charging.cpp': 'x' },
        { declaredSize: { 'a/charging.cpp': 60_000_000 } },
      ),
    ],
  ])('answers 400 %s and creates nothing', async (code, zip) => {
    const res = await upload(ctx.lecturer, zip).expect(400);
    expect(res.body).toEqual({
      statusCode: 400,
      code,
      message: expect.any(String),
    });
    expectNothingStored();
  });

  it('answers 400 missing_files without a file', async () => {
    const res = await post(ctx.lecturer)
      .field('llmReviewAllowed', 'true')
      .expect(400);
    expect(res.body.code).toBe('missing_files');
  });
});

// Module thật: nối dây và giới hạn tải lên lấy từ cấu hình.
describeMongo('BulkModule (MongoDB)', (uri) => {
  const savedEnv = process.env;
  let app: INestApplication;
  let connection: Connection;

  beforeAll(async () => {
    process.env = {
      ...savedEnv,
      JWT_SECRET: TEST_JWT_SECRET,
      AI_SERVICE_URL: 'http://127.0.0.1:9',
      AI_SERVICE_TOKEN: 'T'.repeat(32),
      USER_REF_SECRET: 'S'.repeat(32),
      STUDENT_REF_SECRET: 'R'.repeat(32),
      BULK_MAX_BYTES: '2000',
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        MongooseModule.forRoot(uri, { dbName: randomDbName() }),
        BulkModule,
      ],
      providers: [JwtStrategy],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new MulterErrorFilter(app.getHttpAdapter()));
    app.use(requestIdMiddleware);
    app.use(cookieParser());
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
    }
  });

  const createAssignment = (lecturerId: string) =>
    connection.model(Assignment.name).create({
      courseId: newId(),
      semester: 'HK251',
      index: 1,
      title: 'Bài A',
      status: 'open',
      lecturerIds: [lecturerId],
    });

  it.each<[string, Record<string, string>, number]>([
    ['a second field', { llmReviewAllowed: 'true', other: 'x' }, 400],
    ['a field over 64 bytes', { llmReviewAllowed: 'x'.repeat(65) }, 400],
    ['one short field', { llmReviewAllowed: 'true' }, 409],
  ])('limits the form: %s', async (_, fields, status) => {
    const lecturer = { userId: newId(), role: Role.LECTURE };
    const assignment = await createAssignment(lecturer.userId);
    await request(app.getHttpServer())
      .post(`/assignments/${assignment._id}/submissions/bulk`)
      .set('Cookie', authCookie(lecturer))
      .field(fields)
      .attach('file', CLASS, 'lop.zip')
      .expect(status);
  });

  it('refuses a field name that is a path', async () => {
    const lecturer = { userId: newId(), role: Role.LECTURE };
    const assignment = await createAssignment(lecturer.userId);
    const { body } = await request(app.getHttpServer())
      .post(`/assignments/${assignment._id}/submissions/bulk`)
      .set('Cookie', authCookie(lecturer))
      .field('llmReviewAllowed[a]', 'true')
      .attach('file', CLASS, 'lop.zip')
      .expect(400);
    expect(body.message).toBe('Field name nesting too deep');
  });

  it('refuses a zip over BULK_MAX_BYTES with the default 413', async () => {
    const lecturer = { userId: newId(), role: Role.LECTURE };
    const assignment = await createAssignment(lecturer.userId);
    const upload = (bytes: number) =>
      request(app.getHttpServer())
        .post(`/assignments/${assignment._id}/submissions/bulk`)
        .set('Cookie', authCookie(lecturer))
        .field('llmReviewAllowed', 'true')
        .attach('file', Buffer.alloc(bytes), 'lop.zip');

    const tooLarge = await upload(2001).expect(413);
    expect(tooLarge.body).not.toHaveProperty('code');
    // Đúng bằng giới hạn thì qua được multer; bài này chưa có tiêu chí nào.
    const accepted = await upload(2000).expect(409);
    expect(accepted.body.code).toBe('assessment_not_ready');
  });
});
