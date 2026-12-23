import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { Connection } from 'mongoose';
import * as request from 'supertest';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { TestGroup } from 'src/model/schemas/testGroup.schema';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { CriterionModule } from './criterion.module';
import { CriterionService } from './criterion.service';

// Mongo thật: index unique, giá trị mặc định và `config: {}` đều do Mongoose quyết định.
describeMongo('Criteria (HTTP)', (uri) => {
  const savedEnv = process.env;
  let app: INestApplication;
  let connection: Connection;

  const lecturer = { userId: newId(), role: Role.LECTURE };
  const otherLecturer = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };
  const student = { userId: newId(), role: Role.USER };
  // Còn trong lecturerIds của bài nhưng vai trò đã đổi.
  const demoted = { userId: newId(), role: Role.USER };
  const levels = ['Chưa có', 'Một phần', 'Khá', 'Tốt'];

  let assignA: string;
  let assignB: string;
  let groupA: string;
  let groupB: string;

  beforeAll(async () => {
    process.env = {
      ...savedEnv,
      JWT_SECRET: TEST_JWT_SECRET,
      AI_SERVICE_TOKEN: 'T'.repeat(32),
      USER_REF_SECRET: 'S'.repeat(32),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        MongooseModule.forRoot(uri, { dbName: randomDbName() }),
        CriterionModule,
      ],
      providers: [JwtStrategy],
    }).compile();
    connection = moduleRef.get<Connection>(getConnectionToken());
    await Promise.all(Object.values(connection.models).map((m) => m.init()));
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterAll(async () => {
    process.env = savedEnv;
    try {
      await connection?.dropDatabase();
    } finally {
      await app?.close();
    }
  });

  const seedAssignment = async (lecturerId: string) => {
    const assignment = await connection.model(Assignment.name).create({
      courseId: newId(),
      semester: 'HK251',
      index: 1,
      title: 'Bài A',
      status: 'open',
      lecturerIds: [lecturerId, demoted.userId],
      outcomes: ['CĐR1', 'CĐR2', 'MụcTiêu'].map((code) => ({
        code: code.normalize('NFC'),
        description: 'x',
        courseOutcomeCodes: [],
      })),
    });
    const group = await connection.model(TestGroup.name).create({
      assignmentId: assignment._id,
      name: 'Nhóm',
      visibility: 'hidden',
      kind: 'io',
      compare: 'trim',
      storageId: newId(),
      filename: 'a.zip',
      size: 1,
      sha256: 'a'.repeat(64),
      uncompressedSize: 1,
      createdBy: lecturerId,
    });
    return [String(assignment._id), String(group._id)];
  };

  // Mỗi ca dùng bài riêng nên không cần dọn collection.
  beforeEach(async () => {
    [assignA, groupA] = await seedAssignment(lecturer.userId);
    [assignB, groupB] = await seedAssignment(otherLecturer.userId);
  });

  const http = () => request(app.getHttpServer());
  const list = (who = lecturer, id = assignA) =>
    http().get(`/assignments/${id}/criteria`).set('Cookie', authCookie(who));
  const create = (body: object, who = lecturer, id = assignA) =>
    http()
      .post(`/assignments/${id}/criteria`)
      .set('Cookie', authCookie(who))
      .send(body);
  const patch = (id: string, body: object, who = lecturer) =>
    http().patch(`/criteria/${id}`).set('Cookie', authCookie(who)).send(body);
  const remove = (id: string, who = lecturer) =>
    http().delete(`/criteria/${id}`).set('Cookie', authCookie(who));

  const testsInput = (extra: object = {}) => ({
    code: 'T1',
    title: 'Chạy đúng',
    evidence: 'tests',
    outcomeCodes: ['CĐR1'],
    config: { groups: [groupA] },
    ...extra,
  });
  const staticInput = (extra: object = {}) => ({
    code: 'S1',
    title: 'Sạch bộ nhớ',
    evidence: 'static',
    outcomeCodes: ['CĐR1', 'CĐR2'],
    config: {
      rules: [{ kind: 'sanitizer_clean' }, { kind: 'max_cyclomatic', max: 10 }],
    },
    weight: 2,
    threshold: 0.8,
    ...extra,
  });
  const reviewInput = (extra: object = {}) => ({
    code: 'R1',
    title: 'Phân rã hàm',
    description: 'Hàm có nhiệm vụ rõ ràng',
    evidence: 'review',
    levels,
    outcomeCodes: ['CĐR2'],
    config: {},
    specSections: ['3', '3.1'],
    ...extra,
  });
  const created = async (body: object) =>
    (await create(body).expect(201)).body as { id: string; revision: number };

  it('creates the three kinds and lists them by code', async () => {
    const t = await created(testsInput());
    const s = await created(staticInput());
    const r = await created(reviewInput());
    expect(t).toEqual({
      ...testsInput(),
      id: expect.any(String),
      assignmentId: assignA,
      description: '',
      levels: [],
      specSections: [],
      weight: 1,
      threshold: 0.5,
      revision: 0,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(s).toMatchObject(staticInput());
    expect(r).toMatchObject(reviewInput());
    expect(r).toHaveProperty('config', {});
    expect((await list().expect(200)).body).toEqual([r, s, t]);
    expect((await list(admin).expect(200)).body).toHaveLength(3);
    expect((await list(admin, assignB).expect(200)).body).toEqual([]);
  });

  it('lists the same criteria for the assessment snapshot', async () => {
    await created(testsInput());
    await created(reviewInput());
    const snapshot = await app.get(CriterionService).listForSnapshot(assignA);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual((await list()).body);
  });

  it('answers criterion_exists to a used code, per assignment', async () => {
    const answers = await Promise.all([
      create(testsInput()),
      create(testsInput({ title: 'Khác' })),
    ]);
    expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(answers.find((res) => res.status === 409).body).toEqual({
      statusCode: 409,
      code: 'criterion_exists',
      message: expect.any(String),
    });
    await create(
      testsInput({ config: { groups: [groupB] } }),
      admin,
      assignB,
    ).expect(201);
  });

  it('matches outcome codes sent in NFD', async () => {
    const code = 'MụcTiêu'.normalize('NFC');
    const res = await create(
      testsInput({ outcomeCodes: [code.normalize('NFD')] }),
    ).expect(201);
    expect(res.body.outcomeCodes).toEqual([code]);
  });

  it.each<[string, () => object, string]>([
    [
      'an unknown outcome',
      () => testsInput({ outcomeCodes: ['CĐR1', 'CĐR9'] }),
      'unknown_outcome',
    ],
    [
      'a test group of another assignment',
      () => testsInput({ config: { groups: [groupA, groupB] } }),
      'unknown_test_group',
    ],
    [
      'a test group that does not exist',
      () => testsInput({ config: { groups: [newId()] } }),
      'unknown_test_group',
    ],
    [
      'three review levels',
      () => reviewInput({ levels: levels.slice(1) }),
      'invalid_levels',
    ],
    [
      'an unknown static rule',
      () => staticInput({ config: { rules: [{ kind: 'clang_tidy' }] } }),
      'invalid_config',
    ],
    [
      'a repeated test group',
      () => testsInput({ config: { groups: [groupA, groupA] } }),
      'invalid_config',
    ],
    [
      'a repeated static rule',
      () =>
        staticInput({
          config: {
            rules: [{ kind: 'sanitizer_clean' }, { kind: 'sanitizer_clean' }],
          },
        }),
      'invalid_config',
    ],
    [
      'an outcome repeated in another Unicode form',
      () =>
        testsInput({
          outcomeCodes: [
            'MụcTiêu'.normalize('NFC'),
            'MụcTiêu'.normalize('NFD'),
          ],
        }),
      'invalid_config',
    ],
  ])('rejects %s', async (_, body, code) => {
    const res = await create(body()).expect(400);
    expect(res.body).toEqual({
      statusCode: 400,
      code,
      message: expect.any(String),
    });
    expect((await list()).body).toEqual([]);
  });

  it.each<[string, object]>([
    ['a code with a space', { code: 'T 1' }],
    ['a code of 21 characters', { code: 'T'.repeat(21) }],
    ['an empty title', { title: '' }],
    ['an unknown evidence', { evidence: 'manual' }],
    ['no outcome', { outcomeCodes: [] }],
    ['a config that is a list', { config: [] }],
    ['a missing config', { config: undefined }],
    ['a zero weight', { weight: 0 }],
    ['a weight above 100', { weight: 101 }],
    ['a null weight', { weight: null }],
    ['a threshold above 1', { threshold: 1.1 }],
    ['an empty level', { levels: [''] }],
    ['a bad section number', { specSections: ['3.'] }],
    ['a description of 2001 characters', { description: 'x'.repeat(2001) }],
  ])('answers 400 to %s', async (_, extra) => {
    await create(testsInput(extra)).expect(400);
    expect((await list()).body).toEqual([]);
  });

  it('allows 50 criteria', async () => {
    await connection.model(Criterion.name).insertMany(
      Array.from({ length: 49 }, (_, i) => ({
        ...testsInput({ code: `X${i}` }),
        assignmentId: assignA,
      })),
    );
    await create(testsInput({ code: 'T50' })).expect(201);
    const res = await create(testsInput({ code: 'T51' })).expect(400);
    expect(res.body.code).toBe('too_many_criteria');
    expect((await list()).body).toHaveLength(50);
  });

  describe('PATCH', () => {
    it('changes the sent fields only and bumps the revision', async () => {
      const before = await created(staticInput());
      const res = await patch(before.id, { weight: 3, revision: 0 }).expect(
        200,
      );
      expect(res.body).toEqual({
        ...before,
        weight: 3,
        revision: 1,
        updatedAt: expect.any(String),
      });
    });

    it('answers edit_conflict to an old revision', async () => {
      const { id } = await created(testsInput());
      const answers = await Promise.all(
        [3, 4].map((weight) => patch(id, { weight, revision: 0 })),
      );
      expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
      const winner = answers.find((res) => res.status === 200).body;
      const loser = answers.find((res) => res.status === 409).body;
      expect(loser.code).toBe('edit_conflict');
      expect((await list()).body).toEqual([winner]);
    });

    it('answers edit_conflict, not unknown_outcome, to an old revision', async () => {
      const { id } = await created(testsInput());
      const { body: current } = await patch(id, {
        weight: 3,
        revision: 0,
      }).expect(200);
      const res = await patch(id, {
        outcomeCodes: ['CĐR1', 'CĐR9'],
        revision: 0,
      }).expect(409);
      expect(res.body.code).toBe('edit_conflict');
      expect((await list()).body).toEqual([current]);
    });

    it('matches outcome codes sent in NFD', async () => {
      const code = 'MụcTiêu'.normalize('NFC');
      const { id } = await created(testsInput());
      const res = await patch(id, {
        outcomeCodes: [code.normalize('NFD')],
        revision: 0,
      }).expect(200);
      expect(res.body.outcomeCodes).toEqual([code]);
    });

    it('checks the shape after merging the change', async () => {
      const { id } = await created(testsInput());
      const kind = await patch(id, { evidence: 'review', revision: 0 });
      expect([kind.status, kind.body.code]).toEqual([400, 'invalid_levels']);
      const config = await patch(id, {
        evidence: 'review',
        levels,
        revision: 0,
      });
      expect([config.status, config.body.code]).toEqual([
        400,
        'invalid_config',
      ]);
      const res = await patch(id, {
        evidence: 'review',
        levels,
        config: {},
        revision: 0,
      }).expect(200);
      expect(res.body).toMatchObject({ evidence: 'review', levels });
      expect(res.body.config).toEqual({});
      expect((await list()).body).toEqual([res.body]);
    });

    it.each<[string, () => object, string]>([
      [
        'an unknown outcome',
        () => ({ outcomeCodes: ['CĐR9'] }),
        'unknown_outcome',
      ],
      [
        'a test group of another assignment',
        () => ({ config: { groups: [groupB] } }),
        'unknown_test_group',
      ],
      [
        'a repeated outcome',
        () => ({ outcomeCodes: ['CĐR1', 'CĐR1'] }),
        'invalid_config',
      ],
    ])('rejects %s', async (_, change, code) => {
      const before = await created(testsInput());
      const res = await patch(before.id, { ...change(), revision: 0 });
      expect([res.status, res.body.code]).toEqual([400, code]);
      expect((await list()).body).toEqual([before]);
    });

    it.each<[string, object]>([
      ['a new code', { code: 'T2', revision: 0 }],
      ['the same code', { code: 'T1', revision: 0 }],
      ['a missing revision', { weight: 2 }],
      ['a null title', { title: null, revision: 0 }],
      ['a null weight', { weight: null, revision: 0 }],
    ])('answers 400 to %s', async (_, body) => {
      const before = await created(testsInput());
      await patch(before.id, body).expect(400);
      expect((await list()).body).toEqual([before]);
    });
  });

  it('accepts one of two parallel outcome writes on an assignment stored before M5', async () => {
    const raw = connection.model(Assignment.name).collection;
    const { insertedId } = await raw.insertOne({
      courseId: newId(),
      semester: 'HK251',
      index: 1,
      title: 'Bài cũ',
      status: 'open',
      lecturerIds: [lecturer.userId],
    });
    const answers = await Promise.all(
      ['CĐR1', 'CĐR2'].map((code) =>
        http()
          .put(`/assignments/${insertedId}/outcomes`)
          .set('Cookie', authCookie(lecturer))
          .send({
            outcomes: [{ code, description: 'x', courseOutcomeCodes: [] }],
            revision: 0,
          }),
      ),
    );
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    const winner = answers.find((res) => res.status === 200).body;
    const loser = answers.find((res) => res.status === 409).body;
    expect(loser.code).toBe('edit_conflict');
    expect(winner).toMatchObject({ outcomeThreshold: 0.6, revision: 1 });
    expect(await raw.findOne({ _id: insertedId })).toMatchObject({
      outcomes: winner.outcomes,
      outcomesRevision: 1,
    });
  });

  it('deletes a criterion', async () => {
    const { id } = await created(testsInput());
    await remove(id).expect(204);
    expect((await list()).body).toEqual([]);
    await remove(id).expect(404);
  });

  it('answers 404 for an unknown criterion or assignment', async () => {
    for (const id of [newId(), 'not-an-id']) {
      await patch(id, { weight: 2, revision: 0 }, admin).expect(404);
      await remove(id, admin).expect(404);
      await list(admin, id).expect(404);
      await create(testsInput(), admin, id).expect(404);
    }
  });

  it('answers 403 to everyone who does not manage the assignment', async () => {
    const before = await created(testsInput());
    for (const who of [otherLecturer, student, demoted]) {
      await list(who).expect(403);
      await create(testsInput({ code: 'T2' }), who).expect(403);
      await patch(before.id, { weight: 2, revision: 0 }, who).expect(403);
      await remove(before.id, who).expect(403);
    }
    expect((await list()).body).toEqual([before]);
  });
});
