import { HttpModule } from '@nestjs/axios';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { MulterModule } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Course } from 'src/model/schemas/course.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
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
import { FakeFileStorage } from '../../../test/helpers/fake-file-storage';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { AiClientService } from '../ai/ai-client.service';
import { JobView } from '../ai/ai-contract';
import { ConsentService } from '../me/consent.service';
import { NotificationService } from '../notification/notification.service';
import { FileStorage } from '../storage/file-storage';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { AssignmentAccess, AssignmentManageGuard } from './assignment-access';
import { AssignmentOutcomesController } from './assignment-outcomes.controller';
import { AssignmentOutcomesService } from './assignment-outcomes.service';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';
import { SpecVersionService, specUploadLimits } from './spec-version.service';

describe('Assignment outcomes (HTTP)', () => {
  let app: INestApplication;
  let ai: Awaited<ReturnType<typeof startFakeAiServer>>;
  let assignmentModel: any;
  let criterionModel: any;
  let job: JobView;

  const courseA = newId();
  const assignA = newId();
  const jobId = newId();
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const otherLecturer = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };
  const student = { userId: newId(), role: Role.USER };
  // Còn trong lecturerIds của bài nhưng vai trò đã đổi.
  const demoted = { userId: newId(), role: Role.USER };

  const O1 = {
    code: 'CĐR1',
    description: 'Phân rã hàm',
    courseOutcomeCodes: ['L.O.1'],
  };
  const O2 = {
    code: 'CĐR2',
    description: 'Dùng mảng',
    courseOutcomeCodes: ['L.O.1', 'L.O.2'],
  };

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    ai = await startFakeAiServer((req, res) =>
      req.url === '/v1/jobs/query'
        ? sendJson(res, 200, { jobs: [job] })
        : sendJson(res, 202, { jobId }),
    );
    // Bài cũ: chưa có `outcomes`, `outcomesRevision`, `outcomeThreshold`.
    assignmentModel = fakeModel([
      {
        _id: assignA,
        courseId: courseA,
        semester: 'HK251',
        index: 1,
        title: 'Bài A',
        status: 'open',
        lecturerIds: [lecturer.userId, demoted.userId],
        protectedIdentifiers: [],
        currentSpecId: null,
        specVersionSeq: 0,
      },
    ]);
    criterionModel = fakeModel();
    const config: AiServiceConfig = {
      baseUrl: ai.url,
      token: 'T'.repeat(40),
      requestTimeoutMs: 2000,
      streamIdleTimeoutMs: 1000,
      draftTimeoutMs: 2000,
      specMaxBytes: 2048,
      chatMaxCodeLines: 10,
      chatHistoryMaxMessages: 40,
      userRefSecret: 'S'.repeat(32),
    };
    const course = {
      _id: courseA,
      id: 'CO1',
      name: 'Môn A',
      outcomes: [
        { code: 'L.O.1', description: 'a' },
        { code: 'L.O.2', description: 'b' },
      ],
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        HttpModule,
        MulterModule.register({ limits: specUploadLimits(config) }),
      ],
      controllers: [AssignmentController, AssignmentOutcomesController],
      providers: [
        AssignmentService,
        AssignmentOutcomesService,
        AssignmentAccess,
        AssignmentManageGuard,
        SpecVersionService,
        AiClientService,
        JwtStrategy,
        {
          provide: ConsentService,
          useValue: { hasConsented: async () => true },
        },
        { provide: NotificationService, useValue: { notifyMany: jest.fn() } },
        { provide: getModelToken(ChatSession.name), useValue: fakeModel() },
        { provide: AI_SERVICE_CONFIG, useValue: config },
        { provide: FileStorage, useValue: new FakeFileStorage() },
        { provide: getModelToken(Assignment.name), useValue: assignmentModel },
        { provide: getModelToken(Course.name), useValue: fakeModel([course]) },
        { provide: getModelToken(Criterion.name), useValue: criterionModel },
        { provide: getModelToken(DocumentFile.name), useValue: fakeModel() },
        { provide: getModelToken(User.name), useValue: fakeModel() },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app.close();
    await ai.close();
  });

  const http = () => request(app.getHttpServer());
  const url = (id = assignA) => `/assignments/${id}/outcomes`;
  const get = (who = lecturer, id = assignA) =>
    http().get(url(id)).set('Cookie', authCookie(who));
  const put = (body: object, who = lecturer, id = assignA) =>
    http().put(url(id)).set('Cookie', authCookie(who)).send(body);

  it('answers the defaults for an assignment without outcomes', async () => {
    const res = await get().expect(200);
    expect(res.body).toEqual({
      assignmentId: assignA,
      outcomes: [],
      outcomeThreshold: 0.6,
      revision: 0,
      suggestedOutcomes: [],
    });
  });

  it('replaces the outcomes and the threshold', async () => {
    const res = await put({
      outcomes: [O1, O2],
      outcomeThreshold: 0.7,
      revision: 0,
    }).expect(200);
    expect(res.body).toEqual({
      assignmentId: assignA,
      outcomes: [O1, O2],
      outcomeThreshold: 0.7,
      revision: 1,
      suggestedOutcomes: [],
    });
    expect((await get(admin).expect(200)).body).toEqual(res.body);
  });

  it('keeps the stored threshold when none is sent', async () => {
    await put({ outcomes: [O1], outcomeThreshold: 0, revision: 0 }).expect(200);
    const res = await put({ outcomes: [O2], revision: 1 }).expect(200);
    expect(res.body).toMatchObject({ outcomes: [O2], outcomeThreshold: 0 });
  });

  it('keeps the first of two writes with the same revision', async () => {
    await put({ outcomes: [O1], revision: 0 }).expect(200);
    const res = await put({
      outcomes: [O2],
      outcomeThreshold: 0.9,
      revision: 0,
    }).expect(409);
    expect(res.body.code).toBe('edit_conflict');
    expect((await get()).body).toMatchObject({
      outcomes: [O1],
      outcomeThreshold: 0.6,
      revision: 1,
    });
  });

  it.each<[string, object[]]>([
    ['drops an outcome a criterion uses', [O1]],
    [
      'links to an unknown course outcome',
      [O1, { ...O2, courseOutcomeCodes: ['L.O.9'] }],
    ],
  ])(
    'answers edit_conflict to an old revision that %s',
    async (_, outcomes) => {
      await put({ outcomes: [O1], revision: 0 }).expect(200);
      await put({ outcomes: [O1, O2], revision: 1 }).expect(200);
      criterionModel.docs.push({
        _id: newId(),
        assignmentId: assignA,
        outcomeCodes: ['CĐR2'],
      });
      const res = await put({ outcomes, revision: 1 }).expect(409);
      expect(res.body.code).toBe('edit_conflict');
      expect((await get()).body).toMatchObject({
        outcomes: [O1, O2],
        revision: 2,
      });
    },
  );

  it.each<[string, object[], string]>([
    [
      'an unknown course outcome',
      [{ ...O1, courseOutcomeCodes: ['L.O.9'] }],
      'unknown_course_outcome',
    ],
    [
      'a duplicate code in another Unicode form',
      [
        { ...O1, code: 'Mục1'.normalize('NFC') },
        { ...O2, code: 'Mục1'.normalize('NFD') },
      ],
      'duplicate_code',
    ],
  ])('rejects %s', async (_, outcomes, code) => {
    const res = await put({ outcomes, revision: 0 }).expect(400);
    expect(res.body.code).toBe(code);
    expect(assignmentModel.docs[0].outcomes).toBeUndefined();
  });

  it('stores codes in NFC', async () => {
    // `Đ` không tách được ở NFD, nên cần thêm một mã có dấu.
    const code = 'MụcTiêu1'.normalize('NFC');
    expect(code.normalize('NFD')).not.toBe(code);
    const res = await put({
      outcomes: [
        { ...O1, code: 'CĐR1'.normalize('NFD') },
        { ...O2, code: code.normalize('NFD') },
      ],
      revision: 0,
    }).expect(200);
    expect(res.body.outcomes.map((o) => o.code)).toEqual(['CĐR1', code]);
    expect(assignmentModel.docs[0].outcomes[1].code).toBe(code);
  });

  it('refuses to drop an outcome a criterion uses', async () => {
    await put({ outcomes: [O1, O2], revision: 0 }).expect(200);
    criterionModel.docs.push(
      { _id: newId(), assignmentId: assignA, outcomeCodes: ['CĐR2'] },
      { _id: newId(), assignmentId: newId(), outcomeCodes: ['CĐR1'] },
    );
    const res = await put({ outcomes: [], revision: 1 }).expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'outcome_in_use',
      message: expect.any(String),
      codes: ['CĐR2'],
    });
    expect((await get()).body).toMatchObject({
      outcomes: [O1, O2],
      revision: 1,
    });
    // CĐR1 chỉ được dùng ở bài khác.
    await put({ outcomes: [O2], revision: 1 }).expect(200);
  });

  it.each<[string, object]>([
    ['a missing revision', { outcomes: [O1] }],
    [
      'a threshold above 1',
      { outcomes: [], outcomeThreshold: 1.1, revision: 0 },
    ],
    ['a null threshold', { outcomes: [], outcomeThreshold: null, revision: 0 }],
    ['a code with spaces', { outcomes: [{ ...O1, code: 'C 1' }], revision: 0 }],
    [
      'missing courseOutcomeCodes',
      { outcomes: [{ code: 'C1', description: 'x' }], revision: 0 },
    ],
  ])('answers 400 to %s', async (_, body) => {
    await put(body).expect(400);
    expect(assignmentModel.docs[0].outcomes).toBeUndefined();
  });

  it.each([
    ['a student', student],
    ['a lecturer of another assignment', otherLecturer],
    ['a demoted lecturer still in lecturerIds', demoted],
  ])('answers 403 to %s', async (_, who) => {
    await get(who).expect(403);
    await put({ outcomes: [O1], revision: 0 }, who).expect(403);
    expect(assignmentModel.docs[0].outcomes).toBeUndefined();
  });

  it('answers 404 for an unknown assignment', async () => {
    await get(admin, newId()).expect(404);
    await put({ outcomes: [], revision: 0 }, admin, newId()).expect(404);
  });

  describe('suggestions of the current spec', () => {
    // Tải đề, để job nạp chạy xong rồi xác nhận phiên bản đó.
    const confirmSpec = async (fixture: string, outcomes?: unknown) => {
      const base = `/assignments/${assignA}/spec-versions`;
      const cookie = authCookie(lecturer);
      const { documentId } = (
        await http()
          .post(base)
          .set('Cookie', cookie)
          .attach('file', Buffer.from('# Đề bài\n'), 'de.md')
          .expect(201)
      ).body;
      job = { ...readContractJson<JobView>(fixture), jobId, documentId };
      if (outcomes !== undefined) {
        job.result.suggestions.outcomes = outcomes as any;
      }
      const detail = await http()
        .get(`${base}/${documentId}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(detail.body.ingestStatus).toBe('ready');
      const beforeConfirm = (await get()).body.suggestedOutcomes;
      await http()
        .post(`${base}/${documentId}/confirm`)
        .set('Cookie', cookie)
        .send({ protectedIdentifiers: [] })
        .expect(200);
      return { detail: detail.body, beforeConfirm };
    };

    it('lists the outcomes found in the current spec only', async () => {
      const { beforeConfirm } = await confirmSpec(
        'ai-contract/job-ingestion-outcomes.json',
      );
      expect(beforeConfirm).toEqual([]);
      const { suggestedOutcomes } = (await get().expect(200)).body;
      expect(suggestedOutcomes).toEqual(
        readContractJson('ai-contract/job-ingestion-outcomes.json').result
          .suggestions.outcomes,
      );
      expect(suggestedOutcomes).toHaveLength(3);
      expect(suggestedOutcomes[0].code).toBe('CĐR1');
    });

    it('is empty for a job without outcome suggestions', async () => {
      await confirmSpec('ai-contract/job-succeeded.json');
      expect((await get().expect(200)).body.suggestedOutcomes).toEqual([]);
    });

    it('drops malformed suggestions one by one, cuts the list at 20 and logs counts only', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const good = Array.from({ length: 22 }, (_, i) => ({
        code: `C${i}`,
        description: i === 0 ? '😀'.repeat(1000) : `Mô tả ${i}`,
      }));
      const bad = [
        null,
        'C1',
        {},
        { code: 'BAD' },
        { code: 1, description: 'x' },
        { code: 'BAD', description: '' },
        { code: 'BAD', description: 'x'.repeat(1001) },
        { code: 'BAD CODE', description: 'x' },
        { code: 'B'.repeat(21), description: 'x' },
        { code: 'Mục'.normalize('NFD'), description: 'x' },
      ];
      await confirmSpec('ai-contract/job-ingestion-outcomes.json', [
        ...bad,
        ...good.map((outcome) => ({ ...outcome, extra: 1 })),
      ]);
      expect((await get().expect(200)).body.suggestedOutcomes).toEqual(
        good.slice(0, 20),
      );
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0][0]);
      expect(line).toContain('malformed=10 over_limit=2');
      expect(line).not.toMatch(/BAD|Mô tả/);
      warn.mockRestore();
    });

    it.each([[{ code: 'C1' }], ['C1'], [null]])(
      'takes suggestions of %j as none',
      async (outcomes) => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        await confirmSpec('ai-contract/job-ingestion-outcomes.json', outcomes);
        expect((await get().expect(200)).body.suggestedOutcomes).toEqual([]);
        warn.mockRestore();
      },
    );

    it('leaves the spec version view unchanged', async () => {
      const { detail } = await confirmSpec(
        'ai-contract/job-ingestion-outcomes.json',
      );
      expect(Object.keys(detail.ingestSummary).sort()).toEqual([
        'outline',
        'specTokens',
        'suggestedProtectedIdentifiers',
        'tokenEstimate',
        'unitCount',
      ]);
    });
  });
});
