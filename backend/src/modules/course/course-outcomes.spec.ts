import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import mongoose, { Connection } from 'mongoose';
import * as request from 'supertest';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Course, CourseSchema } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { CourseOutcomesService } from './course-outcomes.service';
import { CourseController } from './course.controller';
import { CourseService } from './course.service';

const L1 = { code: 'L.O.1', description: 'Phân rã bài toán' };
const L2 = { code: 'L.O.2', description: 'Dùng mảng và chuỗi' };

const courseId = newId();
const admin = { userId: newId(), role: Role.ADMIN };
const lecturer = { userId: newId(), role: Role.LECTURE };
const otherLecturer = { userId: newId(), role: Role.LECTURE };
const student = { userId: newId(), role: Role.USER };
// Còn trong lecturerIds của bài nhưng vai trò đã đổi.
const demoted = { userId: newId(), role: Role.USER };

async function bootApp(courseModel: any, assignmentModel: any) {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
    controllers: [CourseController],
    providers: [
      CourseService,
      CourseOutcomesService,
      JwtStrategy,
      { provide: getModelToken(Course.name), useValue: courseModel },
      { provide: getModelToken(Assignment.name), useValue: assignmentModel },
      { provide: getModelToken(DocumentFile.name), useValue: fakeModel() },
      { provide: getModelToken(ChatSession.name), useValue: fakeModel() },
      { provide: getModelToken(Message.name), useValue: fakeModel() },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe());
  return listenLocal(app);
}

const putOn = (app: INestApplication, body: object, who = admin, id: string) =>
  request(app.getHttpServer())
    .put(`/course/${id}/outcomes`)
    .set('Cookie', authCookie(who))
    .send(body);

describe('PUT /course/:id/outcomes', () => {
  let app: INestApplication;
  let courseModel: any;
  let assignmentModel: any;

  beforeEach(async () => {
    // Môn cũ: chưa có `outcomes` lẫn `outcomesRevision`.
    courseModel = fakeModel([{ _id: courseId, id: 'CO1', name: 'KTLT' }]);
    assignmentModel = fakeModel([
      {
        _id: newId(),
        courseId,
        lecturerIds: [lecturer.userId, demoted.userId],
        outcomes: [],
      },
      { _id: newId(), courseId: newId(), lecturerIds: [otherLecturer.userId] },
    ]);
    app = await bootApp(courseModel, assignmentModel);
  });
  afterEach(() => app.close());

  const put = (body: object, who = admin, id = courseId) =>
    putOn(app, body, who, id);

  it('replaces the outcomes and shows them in order on the course', async () => {
    const res = await put({ outcomes: [L2, L1], revision: 0 }).expect(200);
    expect(res.body).toEqual({
      id: courseId,
      name: 'KTLT',
      outcomes: [L2, L1],
      outcomesRevision: 1,
    });
    const course = await request(app.getHttpServer())
      .get(`/course/${courseId}`)
      .set('Cookie', authCookie(student))
      .expect(200);
    expect(course.body).toMatchObject({
      outcomes: [L2, L1],
      outcomesRevision: 1,
    });
  });

  it('lets a lecturer with an assignment in the course write', async () => {
    await put({ outcomes: [L1], revision: 0 }, lecturer).expect(200);
    expect(courseModel.docs[0].outcomes).toEqual([L1]);
  });

  it.each([
    ['a lecturer without an assignment in the course', otherLecturer],
    ['a student', student],
    ['a demoted lecturer still in lecturerIds', demoted],
  ])('answers 403 to %s', async (_, who) => {
    const res = await put({ outcomes: [L1], revision: 0 }, who).expect(403);
    expect(res.body.code).toBeUndefined();
    expect(courseModel.docs[0].outcomes).toBeUndefined();
  });

  it.each([newId(), 'not-an-id'])('answers 404 for course %s', async (id) => {
    await put({ outcomes: [], revision: 0 }, admin, id).expect(404);
  });

  it('rejects a duplicate code, also when the two differ only in Unicode form', async () => {
    const composed = { code: 'CĐRÉ', description: 'a' };
    for (const pair of [
      [L1, { ...L1, description: 'khác' }],
      [composed, { ...composed, code: composed.code.normalize('NFD') }],
    ]) {
      const res = await put({ outcomes: pair, revision: 0 }).expect(400);
      expect(res.body.code).toBe('duplicate_code');
    }
    expect(courseModel.docs[0].outcomes).toBeUndefined();
  });

  it('refuses to drop an outcome an assignment is linked to', async () => {
    await put({ outcomes: [L1, L2], revision: 0 }).expect(200);
    assignmentModel.docs[0].outcomes = [
      { code: 'CĐR1', description: 'x', courseOutcomeCodes: ['L.O.2'] },
    ];
    const res = await put({ outcomes: [L1], revision: 1 }).expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'outcome_in_use',
      message: expect.any(String),
      codes: ['L.O.2'],
    });
    expect(courseModel.docs[0]).toMatchObject({
      outcomes: [L1, L2],
      outcomesRevision: 1,
    });
    // Mã không ai dùng thì bỏ được.
    await put({ outcomes: [L2], revision: 1 }).expect(200);
  });

  it.each<[string, object]>([
    [
      'a code with spaces',
      { outcomes: [{ ...L1, code: 'L O 1' }], revision: 0 },
    ],
    [
      'a code of 21 characters',
      { outcomes: [{ ...L1, code: 'x'.repeat(21) }], revision: 0 },
    ],
    [
      'an empty description',
      { outcomes: [{ ...L1, description: '' }], revision: 0 },
    ],
    [
      'a description of 1001 characters',
      { outcomes: [{ ...L1, description: 'x'.repeat(1001) }], revision: 0 },
    ],
    [
      '31 outcomes',
      {
        outcomes: Array.from({ length: 31 }, (_, i) => ({
          ...L1,
          code: `L${i}`,
        })),
        revision: 0,
      },
    ],
    ['an outcome that is not an object', { outcomes: ['L.O.1'], revision: 0 }],
    ['a missing revision', { outcomes: [L1] }],
    ['a negative revision', { outcomes: [L1], revision: -1 }],
    ['missing outcomes', { revision: 0 }],
  ])('answers 400 to %s', async (_, body) => {
    await put(body).expect(400);
    expect(courseModel.docs[0].outcomes).toBeUndefined();
  });

  it('keeps the first of two writes with the same revision', async () => {
    await put({ outcomes: [L1], revision: 0 }).expect(200);
    const res = await put({ outcomes: [L2], revision: 0 }).expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'edit_conflict',
      message: expect.any(String),
    });
    expect(courseModel.docs[0].outcomes).toEqual([L1]);
  });

  it('answers edit_conflict, not outcome_in_use, to an old revision', async () => {
    await put({ outcomes: [L1], revision: 0 }).expect(200);
    await put({ outcomes: [L1, L2], revision: 1 }).expect(200);
    assignmentModel.docs[0].outcomes = [
      { code: 'CĐR1', description: 'x', courseOutcomeCodes: ['L.O.2'] },
    ];
    const res = await put({ outcomes: [L1], revision: 1 }).expect(409);
    expect(res.body.code).toBe('edit_conflict');
    expect(courseModel.docs[0]).toMatchObject({
      outcomes: [L1, L2],
      outcomesRevision: 2,
    });
  });

  it('answers edit_conflict when another write lands after the course was read', async () => {
    const write = courseModel.findOneAndUpdate;
    courseModel.findOneAndUpdate = (...args: unknown[]) => {
      Object.assign(courseModel.docs[0], {
        outcomes: [L2],
        outcomesRevision: 1,
      });
      return write.apply(courseModel, args);
    };
    const res = await put({ outcomes: [L1], revision: 0 }).expect(409);
    expect(res.body.code).toBe('edit_conflict');
    expect(courseModel.docs[0]).toMatchObject({
      outcomes: [L2],
      outcomesRevision: 1,
    });
  });

  it('does not let the other course routes write outcomes', async () => {
    await request(app.getHttpServer())
      .patch(`/course/${courseId}`)
      .set('Cookie', authCookie(admin))
      .send({ name: 'Mới', outcomes: [L1], outcomesRevision: 9 })
      .expect(200);
    expect(courseModel.docs[0]).toEqual({
      _id: courseId,
      id: 'CO1',
      name: 'Mới',
    });
    await request(app.getHttpServer())
      .post('/course')
      .set('Cookie', authCookie(admin))
      .send({ name: 'B', id: 'CO2', outcomes: [L1] })
      .expect(201);
    expect(courseModel.docs[1]).toEqual({
      _id: expect.any(String),
      id: 'CO2',
      name: 'B',
    });
  });
});

describeMongo('PUT /course/:id/outcomes (MongoDB)', (uri) => {
  let app: INestApplication;
  let connection: Connection;

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(uri, { dbName: randomDbName() })
      .asPromise();
    const courses = connection.model(Course.name, CourseSchema);
    await courses.init();
    app = await bootApp(courses, fakeModel());
  });
  afterAll(async () => {
    await app?.close();
    await connection?.dropDatabase();
    await connection?.close();
  });

  it('accepts one of two parallel writes on a course without a revision', async () => {
    const _id = new mongoose.Types.ObjectId();
    const raw = connection.collection('courses');
    await raw.insertOne({ _id, id: 'CO1', name: 'KTLT' });
    const results = await Promise.all(
      [L1, L2].map((outcome) =>
        putOn(app, { outcomes: [outcome], revision: 0 }, admin, String(_id)),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200);
    expect(await raw.findOne({ _id })).toMatchObject({
      outcomes: winner.body.outcomes,
      outcomesRevision: 1,
    });
  });
});
