import { HttpModule } from '@nestjs/axios';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MulterModule } from '@nestjs/platform-express';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { MulterErrorFilter } from 'src/common/multer-error.filter';
import { requestIdMiddleware } from 'src/common/request-id.middleware';
import { AI_SERVICE_CONFIG, AiServiceConfig } from 'src/config/ai-service';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Course } from 'src/model/schemas/course.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  FakeAiHandler,
  sendJson,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { FakeFileStorage } from '../../../test/helpers/fake-file-storage';
import { fakeModel, newId, query } from '../../../test/helpers/fake-model';
import { AiClientService } from '../ai/ai-client.service';
import { JobView, VersionDiffSection } from '../ai/ai-contract';
import { FileStorage } from '../storage/file-storage';
import { ConsentService, LLM_CONSENT_VERSION } from '../me/consent.service';
import { NotificationController } from '../notification/notification.controller';
import { NotificationService } from '../notification/notification.service';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { AssignmentAccess, AssignmentManageGuard } from './assignment-access';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';
import * as specFormat from './spec-format';
import {
  SpecVersionService,
  buildIngestionRequest,
  specUploadLimits,
} from './spec-version.service';

const TOKEN = 'T'.repeat(40);
const REQUEST_ID = 'test-req-0001';
// Phiên chat mở từ trước khi đề đổi.
const SESSION_START = new Date('2026-12-01T08:00:00.000Z');

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

const shapeOf = (value: unknown): unknown => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as object).map(([k, v]) => [k, shapeOf(v)]),
    );
  }
  return typeof value;
};

describe('Spec versions (HTTP)', () => {
  let app: INestApplication;
  let ai: Awaited<ReturnType<typeof startFakeAiServer>>;
  let aiHandler: FakeAiHandler;
  let storage: FakeFileStorage;
  let assignmentModel: any;
  let documentModel: any;
  let sessionModel: any;
  let notificationModel: any;
  let logged: unknown[][];
  let errorSpy: jest.SpyInstance;
  const jobViews = new Map<string, JobView>();

  const courseA = newId();
  const lecturerA = { userId: newId(), role: Role.LECTURE };
  const lecturerB = { userId: newId(), role: Role.LECTURE };
  const student = { userId: newId(), role: Role.USER };
  const admin = { userId: newId(), role: Role.ADMIN };
  const assignA = newId();
  const assignB = newId();
  const docB = newId();

  const assignmentSeed = (
    _id: string,
    lecturerId: string,
    extra: object = {},
  ) => ({
    _id,
    courseId: courseA,
    semester: 'HK251',
    index: 1,
    title: 'Bài A',
    status: 'open',
    lecturerIds: [lecturerId],
    protectedIdentifiers: [],
    currentSpecId: null,
    specVersionSeq: 0,
    ...extra,
  });

  const defaultAi: FakeAiHandler = (req, res) => {
    if (req.url === '/v1/ingestions') {
      return sendJson(res, 202, { jobId: newId() });
    }
    if (req.url === '/v1/jobs/query') {
      return sendJson(res, 200, {
        jobs: req.json.ids
          .map((id: string) => jobViews.get(id))
          .filter(Boolean),
      });
    }
    res.writeHead(204);
    res.end();
  };

  const ingestionRequests = () =>
    ai.requests.filter((r) => r.url === '/v1/ingestions');

  async function boot(
    documents: object[] = [],
    assignments: object[] = [
      assignmentSeed(assignA, lecturerA.userId),
      assignmentSeed(assignB, lecturerB.userId),
    ],
    specMaxBytes = 2048,
  ) {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    ai = await startFakeAiServer((req, res) => aiHandler(req, res));
    storage = new FakeFileStorage();
    assignmentModel = fakeModel(assignments as any[]);
    documentModel = fakeModel(documents as any[]);
    sessionModel = fakeModel();
    notificationModel = fakeModel();
    const config: AiServiceConfig = {
      baseUrl: ai.url,
      token: TOKEN,
      requestTimeoutMs: 2000,
      streamIdleTimeoutMs: 1000,
      draftTimeoutMs: 2000,
      specMaxBytes,
      chatMaxCodeLines: 10,
      chatHistoryMaxMessages: 40,
      userRefSecret: 'S'.repeat(32),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        HttpModule,
        MulterModule.register({ limits: specUploadLimits(config) }),
      ],
      controllers: [AssignmentController, NotificationController],
      providers: [
        AssignmentService,
        AssignmentAccess,
        AssignmentManageGuard,
        SpecVersionService,
        AiClientService,
        NotificationService,
        ConsentService,
        JwtStrategy,
        { provide: AI_SERVICE_CONFIG, useValue: config },
        { provide: FileStorage, useValue: storage },
        { provide: getModelToken(Assignment.name), useValue: assignmentModel },
        {
          provide: getModelToken(Course.name),
          useValue: fakeModel([{ _id: courseA, id: 'CO1', name: 'Môn A' }]),
        },
        {
          provide: getModelToken(User.name),
          useValue: fakeModel(
            // Giảng viên và admin đã đồng ý bản hiện hành (F12), trừ ca test nêu khác.
            [lecturerA, lecturerB, admin].map((u) => ({
              _id: u.userId,
              llmConsentAt: new Date(),
              llmConsentVersion: LLM_CONSENT_VERSION,
            })),
          ),
        },
        { provide: getModelToken(DocumentFile.name), useValue: documentModel },
        { provide: getModelToken(ChatSession.name), useValue: sessionModel },
        {
          provide: getModelToken(Notification.name),
          useValue: notificationModel,
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(requestIdMiddleware);
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    app.useGlobalFilters(new MulterErrorFilter(app.getHttpAdapter()));
    await listenLocal(app);
  }

  beforeEach(() => {
    aiHandler = defaultAi;
    jobViews.clear();
    logged = [];
    errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((...args: unknown[]) => void logged.push(args));
    for (const level of ['warn', 'log', 'debug', 'verbose'] as const) {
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

  const http = () => request(app.getHttpServer());
  const as = (who: { userId: string; role: Role }) => authCookie(who);
  const base = (id = assignA) => `/assignments/${id}/spec-versions`;

  const upload = (
    who: { userId: string; role: Role },
    content: Buffer | string = '# Đề bài\nChuẩn hoá biển số\n',
    opts: { id?: string; filename?: string; contentType?: string } = {},
  ) =>
    http()
      .post(base(opts.id))
      .set('Cookie', as(who))
      .set('X-Request-Id', REQUEST_ID)
      .attach('file', Buffer.from(content), {
        filename: opts.filename ?? 'de-bai.md',
        contentType: opts.contentType ?? 'application/octet-stream',
      });

  const readyDoc = (extra: object = {}): any => ({
    _id: newId(),
    assignmentId: assignA,
    courseId: courseA,
    kind: 'spec',
    version: 1,
    format: 'md',
    filename: 'a.md',
    mimetype: 'text/markdown',
    size: 10,
    language: 'vi',
    userId: lecturerA.userId,
    storageId: newId(),
    ingestStatus: 'ready',
    ingestError: null,
    ingestWarnings: [],
    ingestSummary: {
      unitCount: 1,
      specTokens: 10,
      tokenEstimate: 'chars/3.0',
      outline: [],
      suggestedProtectedIdentifiers: [],
    },
    createdAt: new Date('2026-12-11T08:00:00.000Z'),
    ...extra,
  });

  const queuedDoc = (extra: object = {}): any =>
    readyDoc({
      ingestStatus: 'queued',
      ingestSummary: null,
      ingestJobId: newId(),
      ...extra,
    });

  const failedDoc = (code: string, extra: object = {}): any =>
    readyDoc({
      ingestStatus: 'failed',
      ingestSummary: null,
      ingestError: { code, message: 'lỗi' },
      ingestJobId: newId(),
      ...extra,
    });

  const jobFor = (doc: any, extra: Partial<JobView> = {}): JobView => ({
    ...readContractJson<JobView>('ai-contract/job-succeeded.json'),
    jobId: doc.ingestJobId,
    documentId: String(doc._id),
    ...extra,
  });

  describe('upload', () => {
    beforeEach(() => boot());

    it('accepts a markdown file, queues ingestion and sends the contract body', async () => {
      const res = await upload(lecturerA).expect(201);
      expect(res.body).toMatchObject({
        version: 1,
        format: 'md',
        filename: 'de-bai.md',
        language: 'vi',
        ingestStatus: 'queued',
        isCurrent: false,
      });
      const doc = documentModel.docs[0];
      expect(doc.courseId).toBe(courseA);
      expect(doc.filename).toBe('de-bai.md');
      expect(doc.url).toBe('');
      expect(doc.mimetype).toBe('text/markdown');
      expect(doc.size).toBe(Buffer.byteLength('# Đề bài\nChuẩn hoá biển số\n'));
      expect(doc.userId).toBe(lecturerA.userId);
      expect(doc.assignmentId).toBe(assignA);
      expect(doc.kind).toBe('spec');
      expect(doc.format).toBe('md');
      expect(doc.version).toBe(1);
      expect(doc.language).toBe('vi');
      expect(doc.ingestStatus).toBe('queued');
      expect(storage.files.has(doc.storageId)).toBe(true);
      expect(doc.ingestJobId).toBeTruthy();

      const [sent] = ingestionRequests();
      expect(sent.headers['x-request-id']).toBe(REQUEST_ID);
      expect(sent.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(sent.json).toEqual({
        kind: 'spec',
        documentId: String(doc._id),
        assignmentId: assignA,
        courseId: courseA,
        storageId: doc.storageId,
        version: 1,
        format: 'md',
        filename: 'de-bai.md',
        language: 'vi',
        context: { courseName: 'Môn A', assignmentTitle: 'Bài A' },
      });
    });

    it('stores the declared language and decodes a Vietnamese file name', async () => {
      const res = await upload(lecturerA, '# x', {
        filename: 'Đề bài.md',
      })
        .field('language', 'en')
        .expect(201);
      expect(res.body.filename).toBe('Đề bài.md');
      expect(res.body.language).toBe('en');
      expect(documentModel.docs[0].filename).toBe('Đề bài.md');
    });

    it('rejects an unknown language with 400', async () => {
      await upload(lecturerA).field('language', 'fr').expect(400);
      expect(documentModel.docs).toHaveLength(0);
    });

    it('gives two concurrent uploads different versions', async () => {
      const [a, b] = await Promise.all([upload(lecturerA), upload(lecturerA)]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect([a.body.version, b.body.version].sort()).toEqual([1, 2]);
    });

    it('rejects a PNG renamed to .pdf with 415 and leaves nothing behind', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const res = await upload(lecturerA, png, { filename: 'a.pdf' }).expect(
        415,
      );
      expect(res.body).toEqual(err(415, 'unsupported_format'));
      expect(documentModel.docs).toHaveLength(0);
      expect(storage.files.size).toBe(0);
      expect(assignmentModel.docs[0].specVersionSeq).toBe(0);
    });

    it('rejects an xlsx renamed to .docx with 415', async () => {
      const zip = Buffer.concat([
        Buffer.from([0x50, 0x4b, 3, 4]),
        Buffer.from('xl/workbook.xml'),
      ]);
      await upload(lecturerA, zip, { filename: 'a.docx' }).expect(415);
      expect(storage.files.size).toBe(0);
    });

    it('rejects UTF-16 markdown with 415', async () => {
      const utf16 = Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from('# Đề', 'utf16le'),
      ]);
      await upload(lecturerA, utf16, { filename: 'a.md' }).expect(415);
    });

    it('answers 413 above the size limit and accepts exactly the limit', async () => {
      await upload(lecturerA, 'a'.repeat(3072)).expect(413);
      expect(documentModel.docs).toHaveLength(0);
      await upload(lecturerA, 'a'.repeat(2049)).expect(413);
      await upload(lecturerA, 'a'.repeat(2048)).expect(201);
    });

    it('refuses a field name that is a path', async () => {
      const { body } = await http()
        .post(base())
        .set('Cookie', as(lecturerA))
        .field('language[a]', 'vi')
        .attach('file', Buffer.from('# Đề'), 'a.md')
        .expect(400);
      expect(body.message).toBe('Field name nesting too deep');
    });

    it('answers 400 when the file part is missing', async () => {
      await http()
        .post(base())
        .set('Cookie', as(lecturerA))
        .field('language', 'vi')
        .expect(400);
    });

    it('answers 500 and keeps no record when GridFS fails', async () => {
      storage.failNextSave = true;
      await upload(lecturerA).expect(500);
      expect(documentModel.docs).toHaveLength(0);
    });

    it('removes the stored file when creating the record fails', async () => {
      documentModel.create.mockRejectedValueOnce(new Error('db down'));
      await upload(lecturerA).expect(500);
      expect(storage.files.size).toBe(0);
      expect(documentModel.docs).toHaveLength(0);
    });
  });

  describe('upload guards', () => {
    beforeEach(() => boot());

    it('rejects a student with 403 before multer reads the file', async () => {
      const detect = jest.spyOn(specFormat, 'detectSpecFormat');
      await upload(student, 'a'.repeat(3072)).expect(403);
      expect(storage.files.size).toBe(0);
      expect(detect).not.toHaveBeenCalled();
    });

    it('rejects a lecturer of another assignment with 403', async () => {
      await upload(lecturerB).expect(403);
      expect(storage.files.size).toBe(0);
    });

    it('returns 401 without a cookie', async () => {
      await http().post(base()).expect(401);
    });

    it('gives 409 llm_consent_required to a lecturer who has not consented, before reading the file', async () => {
      const lecturerC = { userId: newId(), role: Role.LECTURE };
      assignmentModel.docs.push(assignmentSeed(newId(), lecturerC.userId));
      const id = assignmentModel.docs.at(-1)._id;
      const detect = jest.spyOn(specFormat, 'detectSpecFormat');
      const res = await upload(lecturerC, 'a'.repeat(1024), { id }).expect(409);
      expect(res.body).toEqual(err(409, 'llm_consent_required'));
      expect(storage.files.size).toBe(0);
      expect(detect).not.toHaveBeenCalled();
      expect(ai.requests).toHaveLength(0);
    });

    it('keeps the role guard first: a student who has not consented still gets 403', async () => {
      await upload(student).expect(403);
    });

    it('rejects two file parts and three text fields with 400', async () => {
      await http()
        .post(base())
        .set('Cookie', as(lecturerA))
        .attach('file', Buffer.from('# a'), 'a.md')
        .attach('file', Buffer.from('# b'), 'b.md')
        .expect(400);
      await http()
        .post(base())
        .set('Cookie', as(lecturerA))
        .field('language', 'vi')
        .field('x', '1')
        .field('y', '2')
        .attach('file', Buffer.from('# a'), 'a.md')
        .expect(400);
      expect(documentModel.docs).toHaveLength(0);
    });
  });

  describe('ai-api failures while uploading', () => {
    beforeEach(() => boot());

    it('keeps the upload as queued when ai-api returns 503, then resends on list', async () => {
      aiHandler = (req, res) => sendJson(res, 503, {});
      const res = await upload(lecturerA).expect(201);
      expect(res.body.ingestStatus).toBe('queued');
      expect(documentModel.docs[0].ingestJobId).toBeFalsy();

      aiHandler = defaultAi;
      const list = await http()
        .get(base())
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(ingestionRequests()).toHaveLength(2);
      expect(ingestionRequests()[1].json.documentId).toBe(
        ingestionRequests()[0].json.documentId,
      );
      expect(list.body[0].ingestStatus).toBe('queued');
      expect(documentModel.docs[0].ingestJobId).toBeTruthy();
    });

    it('does not fail the record on 401 (misconfigured), logs once without the token', async () => {
      aiHandler = (req, res) => sendJson(res, 401, { code: 'unauthorized' });
      const res = await upload(lecturerA).expect(201);
      expect(res.body.ingestStatus).toBe('queued');
      expect(documentModel.docs[0].ingestStatus).toBe('queued');
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(errorSpy.mock.calls[0])).toContain('misconfigured');
      expect(JSON.stringify(logged)).not.toContain(TOKEN);

      aiHandler = defaultAi;
      await http().get(base()).set('Cookie', as(lecturerA)).expect(200);
      expect(ingestionRequests()).toHaveLength(2);
    });

    it('marks the record failed on 422 and never resends it', async () => {
      aiHandler = (req, res) =>
        sendJson(res, 422, { code: 'invalid_request', message: 'x' });
      const res = await upload(lecturerA).expect(201);
      expect(res.body.ingestStatus).toBe('failed');
      expect(res.body.ingestError.code).toBe('internal_error');
      expect(res.body.ingestError.message).toContain('422');

      await http().get(base()).set('Cookie', as(lecturerA)).expect(200);
      await http().get(base()).set('Cookie', as(lecturerA)).expect(200);
      expect(ingestionRequests()).toHaveLength(1);
    });

    it('marks a queued record without a job id failed when the resend gets 422', async () => {
      const doc = queuedDoc({ ingestJobId: undefined });
      await app.close();
      await ai.close();
      await boot([doc]);
      aiHandler = (req, res) => sendJson(res, 422, { code: 'invalid_request' });
      const list = await http()
        .get(base())
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(list.body[0].ingestStatus).toBe('failed');
      expect(list.body[0].ingestError.code).toBe('internal_error');
    });
  });

  describe('buildIngestionRequest', () => {
    it('truncates long names to the K2 limits by code point', () => {
      const long = 'Kỹ thuật lập trình '.repeat(30);
      const body = buildIngestionRequest(
        {
          documentId: newId(),
          assignmentId: newId(),
          courseId: newId(),
          storageId: newId(),
          version: 1,
          format: 'pdf',
          filename: `Đề ${'é'.repeat(300)}.pdf`,
          language: 'vi',
        },
        { courseName: long, assignmentTitle: long },
      );
      const fixture = readContractJson('ai-contract/ingestion-request.json');
      expect(Object.keys(body)).toEqual(Object.keys(fixture));
      expect(Object.keys(body.context)).toEqual(Object.keys(fixture.context));
      expect(Array.from(body.filename).length).toBeLessThanOrEqual(255);
      expect(Array.from(body.context.courseName).length).toBe(200);
      expect(Array.from(body.context.assignmentTitle).length).toBe(200);
    });
  });

  describe('tracking', () => {
    it('answers the list from the database when every version is ready or failed', async () => {
      await boot([readyDoc(), failedDoc('no_text_layer', { version: 2 })]);
      const res = await http()
        .get(base())
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body.map((v) => v.version)).toEqual([2, 1]);
      expect(ai.requests).toHaveLength(0);
    });

    it('maps a succeeded job to ready with the summary, keeping unknown keys harmless', async () => {
      const doc = queuedDoc();
      await boot([doc]);
      const job = jobFor(doc);
      (job.result as any).futureKey = { a: 1 };
      jobViews.set(doc.ingestJobId, job);
      const res = await http()
        .get(base())
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body[0].ingestStatus).toBe('ready');
      expect(res.body[0].ingestSummary.outline[1]).toEqual({
        ref: 'p2',
        page: 2,
        sectionPath: ['3. Nhiệm vụ', '3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe'],
        sectionNo: '3.1',
      });
      expect(res.body[0].ingestWarnings).toEqual([
        { code: 'tables', count: 1 },
      ]);
      expect(res.body[0].ingestSummary.suggestedProtectedIdentifiers).toEqual([
        'normalizePlate',
        'calculateFee',
        'totalFeeByPlate',
      ]);
    });

    it('keeps a warning without a count as count null', async () => {
      const doc = queuedDoc();
      await boot([doc]);
      const job = jobFor(doc);
      // ai gửi `count: null` cho cảnh báo không đếm được (WarningView.count: integer | null).
      job.result.warnings = [{ code: 'no_headings', count: null }];
      jobViews.set(doc.ingestJobId, job);
      const res = await http()
        .get(base())
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body[0].ingestWarnings).toEqual([
        { code: 'no_headings', count: null },
      ]);
    });

    it('keeps a running job running and records the stage change', async () => {
      const doc = queuedDoc();
      await boot([doc]);
      jobViews.set(
        doc.ingestJobId,
        jobFor(doc, { status: 'running', stage: 'reading', result: null }),
      );
      const res = await http()
        .get(base())
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body[0].ingestStatus).toBe('running');
    });

    it('maps a failed job to failed with the reader error code', async () => {
      const doc = queuedDoc();
      await boot([doc]);
      jobViews.set(
        doc.ingestJobId,
        readContractJson<JobView>('ai-contract/job-failed.json') && {
          ...readContractJson<JobView>('ai-contract/job-failed.json'),
          jobId: doc.ingestJobId,
          documentId: String(doc._id),
        },
      );
      const res = await http()
        .get(`${base()}/${doc._id}`)
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body.ingestStatus).toBe('failed');
      expect(res.body.ingestError).toEqual({
        code: 'no_text_layer',
        message: 'PDF không có lớp chữ',
      });
    });

    it('still answers 200 with the stored data when ai-api is down', async () => {
      const doc = queuedDoc();
      await boot([doc]);
      aiHandler = (req, res) => void res.socket.destroy();
      const res = await http()
        .get(base())
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body[0].ingestStatus).toBe('queued');
    });

    it('returns 404 for a malformed id and for a version of another assignment', async () => {
      const other = readyDoc({ _id: docB, assignmentId: assignB });
      await boot([other]);
      await http()
        .get(`${base()}/abc`)
        .set('Cookie', as(lecturerA))
        .expect(404);
      await http()
        .get(`${base()}/${docB}`)
        .set('Cookie', as(lecturerA))
        .expect(404);
    });
  });

  describe('confirm and delete', () => {
    it('refuses to confirm a version that is not ready', async () => {
      const doc = queuedDoc();
      await boot([doc]);
      const res = await http()
        .post(`${base()}/${doc._id}/confirm`)
        .set('Cookie', as(lecturerA))
        .send({ protectedIdentifiers: [] })
        .expect(409);
      expect(res.body).toEqual(err(409, 'spec_not_ready'));
    });

    it('confirms a ready version: sets currentSpecId and the identifiers', async () => {
      const doc = readyDoc();
      await boot([doc]);
      const res = await http()
        .post(`${base()}/${doc._id}/confirm`)
        .set('Cookie', as(lecturerA))
        .send({ protectedIdentifiers: ['calculateFee'] })
        .expect(200);
      expect(res.body.currentSpecId).toBe(String(doc._id));
      expect(res.body.protectedIdentifiers).toEqual(['calculateFee']);
      expect(res.body.courseName).toBe('Môn A');
      expect(assignmentModel.docs[0].currentSpecId).toBe(doc._id);
    });

    it('validates the identifiers on confirm', async () => {
      const doc = readyDoc();
      await boot([doc]);
      await http()
        .post(`${base()}/${doc._id}/confirm`)
        .set('Cookie', as(lecturerA))
        .send({ protectedIdentifiers: ['1abc'] })
        .expect(400);
    });

    it('refuses to delete the current version', async () => {
      const doc = readyDoc();
      await boot(
        [doc],
        [assignmentSeed(assignA, lecturerA.userId, { currentSpecId: doc._id })],
      );
      const res = await http()
        .delete(`${base()}/${doc._id}`)
        .set('Cookie', as(lecturerA))
        .expect(409);
      expect(res.body).toEqual(err(409, 'spec_is_current'));
      expect(documentModel.docs).toHaveLength(1);
    });

    it('refuses to delete a version confirmed after the request read the assignment', async () => {
      const doc = readyDoc();
      await boot([doc]);
      storage.files.set(doc.storageId, Buffer.from('x'));
      // Guard đọc bài khi doc chưa là bản hiện hành; một confirm đồng thời đặt doc làm bản hiện hành ngay sau đó.
      assignmentModel.findById.mockImplementationOnce((id: string) => {
        const live = assignmentModel.docs.find((a: any) => a._id === id);
        const snapshot = { ...live };
        live.currentSpecId = doc._id;
        return query(snapshot);
      });
      const res = await http()
        .delete(`${base()}/${doc._id}`)
        .set('Cookie', as(lecturerA))
        .expect(409);
      expect(res.body).toEqual(err(409, 'spec_is_current'));
      expect(ai.requests).toHaveLength(0);
      expect(storage.files.size).toBe(1);
      expect(documentModel.docs).toHaveLength(1);
    });

    describe('a deletion and a confirmation of the same version', () => {
      let current: any;
      let next: any;
      const confirm = (doc = next) =>
        http()
          .post(`${base()}/${doc._id}/confirm`)
          .set('Cookie', as(lecturerA))
          .send({ protectedIdentifiers: ['moi'] });
      const erase = (doc = next) =>
        http().delete(`${base()}/${doc._id}`).set('Cookie', as(lecturerA));
      const expectUntouched = () =>
        expect(assignmentModel.docs[0]).toMatchObject({
          currentSpecId: current._id,
          protectedIdentifiers: ['cu'],
        });
      // Chạy `during` trong lúc lệnh xoá đầu tiên đang chờ ai-api.
      const whileErasing = async (during: () => Promise<void>) => {
        aiHandler = (req, res) => {
          aiHandler = defaultAi;
          void during().finally(() => res.writeHead(204).end());
        };
        await erase().expect(204);
      };

      beforeEach(async () => {
        [current, next] = [readyDoc(), readyDoc({ version: 2 })];
        await boot(
          [current, next],
          [
            assignmentSeed(assignA, lecturerA.userId, {
              currentSpecId: current._id,
              protectedIdentifiers: ['cu'],
            }),
          ],
        );
      });

      it('refuses the confirmation while the deletion runs', async () => {
        let confirmed: request.Response;
        await whileErasing(async () => {
          confirmed = await confirm();
        });
        expect(confirmed.body).toEqual(err(409, 'spec_deleting'));
        expectUntouched();
        expect(notificationModel.docs).toHaveLength(0);
        expect(documentModel.docs).toEqual([current]);
      });

      it.each([204, 503])(
        'a second deletion that answers %i does not open the version again',
        async (status) => {
          const answers: number[] = [];
          await whileErasing(async () => {
            aiHandler = (req, res) => sendJson(res, status, {});
            answers.push((await erase()).status, (await confirm()).status);
          });
          expect(answers[0]).toBe(status);
          expect(answers[1]).toBeGreaterThanOrEqual(400);
          expectUntouched();
        },
      );

      it('refuses a confirmation that read the version before the deletion', async () => {
        // Xoá xong hẳn giữa lúc xác nhận đọc phiên bản và lúc ghi bản hiện hành.
        const read = documentModel.findOne.getMockImplementation();
        documentModel.findOne.mockImplementationOnce((filter: any) => {
          const found = read(filter);
          return { ...found, exec: () => erase().then(() => found.exec()) };
        });
        expect((await confirm()).body).toEqual(err(409, 'spec_deleting'));
        expectUntouched();
        expect(documentModel.docs).toEqual([current]);
      });

      it('refuses the deletion once the version is confirmed', async () => {
        await confirm().expect(200);
        expect((await erase()).body).toEqual(err(409, 'spec_is_current'));
        await confirm().expect(200);
      });

      // ai-api có thể đã xoá xong dù không kịp trả lời, nên không cho dùng lại bản này.
      it('a failed deletion can only be repeated', async () => {
        aiHandler = (req, res) => sendJson(res, 503, {});
        await erase().expect(503);
        expect((await confirm()).body).toEqual(err(409, 'spec_deleting'));
        aiHandler = defaultAi;
        await erase().expect(204);
        expect(documentModel.docs).toEqual([current]);
      });
    });

    it('deletes another version: ai-api, GridFS file and record', async () => {
      const doc = readyDoc();
      await boot([doc]);
      storage.files.set(doc.storageId, Buffer.from('x'));
      await http()
        .delete(`${base()}/${doc._id}`)
        .set('Cookie', as(lecturerA))
        .expect(204);
      expect(ai.requests).toHaveLength(1);
      expect(ai.requests[0]).toMatchObject({
        method: 'DELETE',
        url: `/v1/documents/${doc._id}`,
      });
      expect(storage.files.size).toBe(0);
      expect(documentModel.docs).toHaveLength(0);
    });

    it('answers 503 ai_unavailable and deletes nothing when ai-api fails', async () => {
      const doc = readyDoc();
      await boot([doc]);
      storage.files.set(doc.storageId, Buffer.from('x'));
      aiHandler = (req, res) => sendJson(res, 503, {});
      const res = await http()
        .delete(`${base()}/${doc._id}`)
        .set('Cookie', as(lecturerA))
        .expect(503);
      expect(res.body).toEqual(err(503, 'ai_unavailable'));
      expect(storage.files.size).toBe(1);
      expect(documentModel.docs).toHaveLength(1);
    });
  });

  describe('confirm notifies students', () => {
    const student2 = { userId: newId(), role: Role.USER };
    const elsewhere = { userId: newId(), role: Role.USER };
    let v1: any;
    let v2: any;

    async function bootWithSessions(currentSpecId: string | null) {
      await boot(
        [v1, v2],
        [assignmentSeed(assignA, lecturerA.userId, { currentSpecId })],
      );
      const session = (userId: string, assignmentId: string) => ({
        _id: newId(),
        userId,
        assignmentId,
        createdAt: SESSION_START,
      });
      sessionModel.docs.push(
        session(student.userId, assignA),
        session(student.userId, assignA),
        session(student2.userId, assignA),
        session(elsewhere.userId, assignB),
      );
    }
    beforeEach(() => {
      v1 = readyDoc({ version: 1 });
      v2 = readyDoc({ version: 2 });
    });

    const confirm = (doc: any) =>
      http()
        .post(`${base()}/${doc._id}/confirm`)
        .set('Cookie', as(lecturerA))
        .set('X-Request-Id', REQUEST_ID)
        .send({ protectedIdentifiers: [] });
    const recipients = () =>
      notificationModel.docs.map((n: any) => n.userId).sort();
    const everyone = [student.userId, student2.userId].sort();

    it('tells every student with a session once', async () => {
      await bootWithSessions(v1._id);
      await confirm(v2).expect(200);
      expect(recipients()).toEqual(everyone);
      for (const n of notificationModel.docs) {
        expect(n).toMatchObject({
          kind: 'spec_updated',
          assignmentId: assignA,
          subjectId: v2._id,
          payload: { documentId: v2._id, version: 2, changeSummary: null },
        });
      }
      const ids = notificationModel.docs.map((n: any) => n._id);
      await confirm(v2).expect(200);
      expect(notificationModel.docs.map((n: any) => n._id)).toEqual(ids);
    });

    it('stays quiet for the first confirmed version, also when it is confirmed again', async () => {
      await bootWithSessions(null);
      await confirm(v1).expect(200);
      await confirm(v1).expect(200);
      expect(notificationModel.docs).toHaveLength(0);
    });

    it('stays quiet when the first confirmed version is not the first upload, also when it is confirmed again', async () => {
      await bootWithSessions(null);
      await confirm(v2).expect(200);
      expect(notificationModel.docs).toHaveLength(0);
      await confirm(v2).expect(200);
      expect(notificationModel.docs).toHaveLength(0);
    });

    it('sends the lost notices of a rollback to the lowest version on a second confirm', async () => {
      await bootWithSessions(v2._id);
      jest
        .spyOn(app.get(NotificationService), 'notifyMany')
        .mockRejectedValueOnce(new Error('crash'));
      await confirm(v1).expect(200);
      expect(notificationModel.docs).toHaveLength(0);
      await confirm(v1).expect(200);
      expect(recipients()).toEqual(everyone);
    });

    it('does not walk the class again once everyone was told', async () => {
      await bootWithSessions(v1._id);
      const notifyMany = jest.spyOn(app.get(NotificationService), 'notifyMany');
      await confirm(v2).expect(200);
      await confirm(v2).expect(200);
      expect(notifyMany).toHaveBeenCalledTimes(1);
    });

    it.each(['archived', 'draft'])(
      'tells nobody while the assignment is %s; a confirm after reopening tells those who chatted before the change',
      async (status) => {
        await bootWithSessions(v1._id);
        assignmentModel.docs[0].status = status;
        await confirm(v2).expect(200);
        expect(assignmentModel.docs[0].currentSpecId).toBe(v2._id);
        expect(notificationModel.docs).toHaveLength(0);

        // Người này chỉ từng thấy v2.
        sessionModel.docs.push({
          _id: newId(),
          userId: elsewhere.userId,
          assignmentId: assignA,
          createdAt: new Date(Date.now() + 1000),
        });
        assignmentModel.docs[0].status = 'open';
        await confirm(v2).expect(200);
        expect(recipients()).toEqual(everyone);
      },
    );

    it('confirms even when notifying fails, and a second confirm notifies', async () => {
      await bootWithSessions(v1._id);
      jest
        .spyOn(app.get(NotificationService), 'notifyMany')
        .mockRejectedValueOnce(new Error('crash'));
      await confirm(v2).expect(200);
      expect(assignmentModel.docs[0].currentSpecId).toBe(v2._id);
      expect(notificationModel.docs).toHaveLength(0);
      const log = JSON.stringify(logged);
      expect(log).toContain('spec_update_notify_failed');
      expect(log).toContain(REQUEST_ID);

      await confirm(v2).expect(200);
      expect(recipients()).toEqual(everyone);
    });

    describe('reopening', () => {
      const patch = (body: object) =>
        http()
          .patch(`/assignments/${assignA}`)
          .set('Cookie', as(lecturerA))
          .set('X-Request-Id', REQUEST_ID)
          .send(body)
          .expect(200);

      it('reopening sends the notice that was due', async () => {
        await bootWithSessions(v1._id);
        await patch({ status: 'archived' });
        await confirm(v2).expect(200);
        expect(notificationModel.docs).toHaveLength(0);
        const res = await patch({ status: 'open' });
        expect(recipients()).toEqual(everyone);
        expect(v2.noticeDueSince).toBeNull();
        expect(assignmentModel.docs[0].lastOpenSpecId).toBeNull();
        expect(res.body).not.toHaveProperty('lastOpenSpecId');
      });

      it('reopening on the same spec sends nothing and clears the mark', async () => {
        await bootWithSessions(v1._id);
        await patch({ status: 'archived' });
        await confirm(v2).expect(200);
        await confirm(v1).expect(200);
        expect(v1.noticeDueSince).toBeInstanceOf(Date);
        await patch({ status: 'open' });
        expect(notificationModel.docs).toHaveLength(0);
        expect(v1.noticeDueSince).toBeNull();
        await confirm(v1).expect(200);
        expect(notificationModel.docs).toHaveLength(0);
      });

      it('reopening twice notifies once', async () => {
        await bootWithSessions(v1._id);
        await patch({ status: 'archived' });
        await confirm(v2).expect(200);
        const notifyMany = jest.spyOn(
          app.get(NotificationService),
          'notifyMany',
        );
        await patch({ status: 'open' });
        await patch({ status: 'open' });
        await patch({ status: 'draft' });
        await patch({ status: 'open' });
        expect(notifyMany).toHaveBeenCalledTimes(1);
        expect(recipients()).toEqual(everyone);
      });

      it('an assignment without lastOpenSpecId sends', async () => {
        await bootWithSessions(v2._id);
        assignmentModel.docs[0].status = 'archived';
        v2.noticeDueSince = new Date();
        await patch({ status: 'open' });
        expect(recipients()).toEqual(everyone);
      });

      it('editing the title of an open assignment sends nothing', async () => {
        await bootWithSessions(v2._id);
        v2.noticeDueSince = new Date();
        await patch({ title: 'Tên mới' });
        expect(notificationModel.docs).toHaveLength(0);
      });

      it('keeps the mark when notifying fails, and the next reopening sends', async () => {
        await bootWithSessions(v1._id);
        await patch({ status: 'archived' });
        await confirm(v2).expect(200);
        jest
          .spyOn(app.get(NotificationService), 'notifyMany')
          .mockRejectedValueOnce(new Error('crash'));
        await patch({ status: 'open' });
        expect(notificationModel.docs).toHaveLength(0);
        expect(v2.noticeDueSince).toBeInstanceOf(Date);
        await patch({ status: 'archived' });
        await patch({ status: 'open' });
        expect(recipients()).toEqual(everyone);
        expect(v2.noticeDueSince).toBeNull();
      });

      it('a notice that failed while open goes out at the next reopening', async () => {
        await bootWithSessions(v1._id);
        jest
          .spyOn(app.get(NotificationService), 'notifyMany')
          .mockRejectedValueOnce(new Error('crash'));
        await confirm(v2).expect(200);
        await patch({ status: 'archived' });
        await patch({ status: 'open' });
        expect(recipients()).toEqual(everyone);
      });

      it('a process that dies before announcing leaves the notice for the next reopening', async () => {
        await bootWithSessions(v1._id);
        await patch({ status: 'archived' });
        await confirm(v2).expect(200);
        jest
          .spyOn(app.get(SpecVersionService), 'announceOnOpen')
          .mockResolvedValueOnce(undefined);
        await patch({ status: 'open' });
        await patch({ status: 'archived' });
        await patch({ status: 'open' });
        expect(recipients()).toEqual(everyone);
      });

      // Bài đổi trong lúc báo: lượt báo cũ chỉ được xoá đúng dấu nó đã đọc.
      it.each([
        ['closed again', { status: 'archived' }],
        ['marked again', { lastOpenSpecId: newId() }],
      ])('announcing keeps the mark of an assignment %s', async (_, change) => {
        await bootWithSessions(v1._id);
        await patch({ status: 'archived' });
        const [stored] = assignmentModel.docs;
        documentModel.findById.mockImplementationOnce(() => {
          Object.assign(stored, change);
          return query(v1);
        });
        await patch({ status: 'open' });
        expect(stored).toMatchObject(change);
        expect(stored.lastOpenSpecId).toBeTruthy();
      });

      it('opens even when the spec cannot be read', async () => {
        await bootWithSessions(v2._id);
        documentModel.findById.mockImplementationOnce(() => {
          throw new Error('crash');
        });
        await patch({ status: 'open' });
        expect(JSON.stringify(logged)).toContain('spec_reopen_announce_failed');
      });
    });
  });

  describe('version diff and change summary', () => {
    const F15 = readContractJson<JobView>(
      'ai-contract/job-succeeded-with-diff.json',
    );
    const DRAFT = F15.result.changeSummaryDraft.text;
    const EDITED = 'Kết quả ví dụ 2 đổi thành 91.000.';
    let v1: any;
    let v2: any;

    // v1 đang áp dụng, v2 đang chờ job; sinh viên có một phiên chat của bài.
    async function bootPair(v2Extra: object = {}) {
      v1 = readyDoc();
      v2 = queuedDoc({ version: 2, previousDocumentId: v1._id, ...v2Extra });
      await boot(
        [v1, v2],
        [assignmentSeed(assignA, lecturerA.userId, { currentSpecId: v1._id })],
      );
      sessionModel.docs.push({
        _id: newId(),
        userId: student.userId,
        assignmentId: assignA,
        createdAt: SESSION_START,
      });
    }
    const finishJob = async () => {
      jobViews.set(v2.ingestJobId, jobFor(v2, { result: F15.result }));
      return diff(v2).expect(200);
    };
    const diff = (doc: any, who = lecturerA) =>
      http().get(`${base()}/${doc._id}/diff`).set('Cookie', as(who));
    const confirm = (body: object = {}) =>
      http()
        .post(`${base()}/${v2._id}/confirm`)
        .set('Cookie', as(lecturerA))
        .send({ protectedIdentifiers: [], ...body });
    const seenByStudent = async () => {
      const assignment = await http()
        .get(`/assignments/${assignA}`)
        .set('Cookie', as(student))
        .expect(200);
      const notifications = await http()
        .get('/notifications')
        .set('Cookie', as(student))
        .expect(200);
      return {
        currentSpec: assignment.body.currentSpec,
        notifications: notifications.body,
        text: assignment.text + notifications.text,
      };
    };

    it('sends previousDocumentId only when the assignment has a current spec', async () => {
      await boot();
      await upload(lecturerA).expect(201);
      expect(shapeOf(ingestionRequests()[0].json)).toEqual(
        shapeOf(readContractJson('ai-contract/ingestion-request.json')),
      );
      const first = documentModel.docs[0];
      expect(first.previousDocumentId).toBeUndefined();

      assignmentModel.docs[0].currentSpecId = first._id;
      await upload(lecturerA).expect(201);
      const sent = ingestionRequests()[1].json;
      expect(shapeOf(sent)).toEqual(
        shapeOf(
          readContractJson('ai-contract/ingestion-request-with-previous.json'),
        ),
      );
      expect(sent.previousDocumentId).toBe(first._id);
      expect(documentModel.docs[1].previousDocumentId).toBe(first._id);
    });

    it('keeps previousDocumentId when a rejected version is retried', async () => {
      await boot(
        [readyDoc({ _id: docB })],
        [assignmentSeed(assignA, lecturerA.userId, { currentSpecId: docB })],
      );
      aiHandler = (_req, res) =>
        sendJson(res, 422, { code: 'invalid_request', message: 'x' });
      const res = await upload(lecturerA).expect(201);
      expect(res.body.ingestStatus).toBe('failed');
      aiHandler = defaultAi;
      await http()
        .post(`${base()}/${res.body.documentId}/retry`)
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(ingestionRequests()[1].json.previousDocumentId).toBe(docB);
    });

    it('shows the diff and the draft to the lecturer once the job succeeds', async () => {
      await bootPair();
      const pending = await diff(v2).expect(200);
      expect(pending.body).toEqual({
        documentId: v2._id,
        version: 2,
        previous: { documentId: v1._id, version: 1 },
        state: 'pending',
        sections: [],
        unchangedCount: 0,
        truncated: false,
        changeSummary: null,
      });
      expect((await finishJob()).body).toEqual({
        documentId: v2._id,
        version: 2,
        previous: { documentId: v1._id, version: 1 },
        state: 'ready',
        sections: F15.result.versionDiff.sections,
        unchangedCount: 25,
        truncated: false,
        changeSummary: { text: DRAFT, source: 'llm', status: 'draft' },
      });
    });

    it('the diff view passes the per-section flag through', async () => {
      await bootPair();
      const [section] = F15.result.versionDiff.sections;
      const sections: VersionDiffSection[] = [
        { ...section, truncated: true },
        { ...section, truncated: false },
        { ...section, truncated: null },
        section, // job trước M6
      ];
      const versionDiff = { ...F15.result.versionDiff, sections };
      jobViews.set(
        v2.ingestJobId,
        jobFor(v2, { result: { ...F15.result, versionDiff } }),
      );
      const { body } = await diff(v2).expect(200);
      expect(body.sections).toEqual(sections);
      expect(body.sections[3]).not.toHaveProperty('truncated');
      expect(body.truncated).toBe(false);
    });

    it('keeps the number of a previous version that was deleted', async () => {
      await bootPair();
      const diffed = (await finishJob()).body;
      documentModel.docs.splice(documentModel.docs.indexOf(v1), 1);
      const { body } = await diff(v2).expect(200);
      expect(body.state).toBe('ready');
      expect(body.previous).toEqual({
        documentId: v1._id,
        version: F15.result.versionDiff.previousVersion,
      });
      expect(body.sections).toEqual(diffed.sections);
    });

    it('answers none for a first version and unavailable without a diff', async () => {
      await bootPair();
      expect((await diff(v1).expect(200)).body).toMatchObject({
        previous: null,
        state: 'none',
      });
      jobViews.set(v2.ingestJobId, jobFor(v2));
      expect((await diff(v2).expect(200)).body).toMatchObject({
        state: 'unavailable',
        sections: [],
        changeSummary: null,
      });
      await diff({ _id: newId() }).expect(404);
    });

    it('never shows the draft to a student, before or after a confirm without a summary', async () => {
      await bootPair();
      await finishJob();
      expect((await seenByStudent()).text).not.toContain(DRAFT);
      await confirm().expect(200);
      const seen = await seenByStudent();
      expect(seen.currentSpec.documentId).toBe(v2._id);
      expect(seen.currentSpec).not.toHaveProperty('changeSummary');
      expect(seen.notifications[0].payload.changeSummary).toBeNull();
      expect(JSON.stringify(seen)).not.toContain(
        F15.result.changeSummaryDraft.model,
      );
      expect(seen.text).not.toContain('ví dụ 2');
      expect((await diff(v2)).body.changeSummary.status).toBe('draft');
    });

    it('publishes a summary edited by the lecturer', async () => {
      await bootPair();
      await finishJob();
      await confirm({ changeSummary: `  ${EDITED}\n` }).expect(200);
      expect(v2.changeSummary).toMatchObject({
        text: EDITED,
        source: 'lecturer',
        status: 'confirmed',
        confirmedBy: lecturerA.userId,
        confirmedAt: expect.any(Date),
      });
      const seen = await seenByStudent();
      expect(seen.currentSpec.changeSummary).toBe(EDITED);
      expect(seen.notifications[0].payload).toEqual({
        documentId: v2._id,
        version: 2,
        changeSummary: EDITED,
      });
    });

    it('keeps source llm when the draft is confirmed as written', async () => {
      await bootPair();
      await finishJob();
      await confirm({ changeSummary: DRAFT }).expect(200);
      expect(v2.changeSummary).toMatchObject({
        source: 'llm',
        status: 'confirmed',
        model: 'fake-aux',
      });
    });

    it('validates the summary length', async () => {
      await bootPair({ ingestStatus: 'ready' });
      await confirm({ changeSummary: 'a'.repeat(4001) }).expect(400);
      await confirm({ changeSummary: '  ' }).expect(400);
      expect(assignmentModel.docs[0].currentSpecId).toBe(v1._id);
      await confirm({ changeSummary: '😀'.repeat(4000) }).expect(200);
    });

    it('stores the summary before switching the spec, and a second confirm finishes the rest', async () => {
      await bootPair();
      await finishJob();
      assignmentModel.findOneAndUpdate.mockImplementationOnce(() => {
        throw new Error('crash');
      });
      await confirm({ changeSummary: EDITED }).expect(500);
      expect(v2.changeSummary.status).toBe('confirmed');
      expect(assignmentModel.docs[0].currentSpecId).toBe(v1._id);
      expect(notificationModel.docs).toHaveLength(0);

      await confirm({ changeSummary: EDITED }).expect(200);
      const seen = await seenByStudent();
      expect(seen.currentSpec.changeSummary).toBe(EDITED);
      expect(seen.notifications).toHaveLength(1);
    });
  });

  describe('withdrawing a confirmed summary', () => {
    const TEXT = 'Đổi ví dụ 2.';
    let v1: any;
    let v2: any;

    const post = (doc: any, body: object) =>
      http()
        .post(`${base()}/${doc._id}/confirm`)
        .set('Cookie', as(lecturerA))
        .send(body);
    const withdraw = (doc: any) => post(doc, { withdrawChangeSummary: true });

    // Bản 2 đã xác nhận kèm tóm tắt, sinh viên đã được báo.
    beforeEach(async () => {
      v1 = readyDoc({ version: 1 });
      v2 = readyDoc({ version: 2 });
      await boot(
        [v1, v2],
        [assignmentSeed(assignA, lecturerA.userId, { currentSpecId: v1._id })],
      );
      sessionModel.docs.push({
        _id: newId(),
        userId: student.userId,
        assignmentId: assignA,
        createdAt: SESSION_START,
      });
      await post(v2, {
        protectedIdentifiers: ['calculateFee'],
        changeSummary: TEXT,
      }).expect(200);
      expect(notificationModel.docs[0].payload.changeSummary).toBe(TEXT);
    });

    it('withdraw returns the summary to draft and clears sent notices', async () => {
      const other = {
        _id: newId(),
        userId: student.userId,
        kind: 'spec_updated',
        subjectId: v1._id,
        payload: { changeSummary: 'Của bản 1' },
      };
      notificationModel.docs.push(other);
      const res = await withdraw(v2).expect(200);
      expect(res.body).toMatchObject({ id: assignA, currentSpecId: v2._id });
      expect(v2.changeSummary).toEqual({
        text: TEXT,
        source: 'lecturer',
        status: 'draft',
      });
      expect(notificationModel.docs[0].payload).toEqual({
        documentId: v2._id,
        version: 2,
        changeSummary: null,
      });
      expect(other.payload.changeSummary).toBe('Của bản 1');
    });

    it('a student no longer sees the withdrawn summary', async () => {
      const seen = () =>
        http()
          .get(`/assignments/${assignA}`)
          .set('Cookie', as(student))
          .expect(200);
      expect((await seen()).body.currentSpec.changeSummary).toBe(TEXT);
      await withdraw(v2).expect(200);
      expect((await seen()).body.currentSpec).not.toHaveProperty(
        'changeSummary',
      );
    });

    it('withdrawing on a version that is not current keeps currentSpecId', async () => {
      await post(v1, { protectedIdentifiers: ['calculateFee'] }).expect(200);
      const before = { ...assignmentModel.docs[0] };
      const due = v2.noticeDueSince;
      const notices = notificationModel.docs.length;
      await withdraw(v2).expect(200);
      expect(v2.changeSummary.status).toBe('draft');
      expect(assignmentModel.docs[0]).toEqual(before);
      expect(before.currentSpecId).toBe(v1._id);
      expect(before.protectedIdentifiers).toEqual(['calculateFee']);
      expect(v2.noticeDueSince).toBe(due);
      expect(notificationModel.docs).toHaveLength(notices);
    });

    it('withdraw does not need protectedIdentifiers, a confirm still does', async () => {
      await withdraw(v2).expect(200);
      await post(v2, {}).expect(400);
      await post(v2, { withdrawChangeSummary: false }).expect(400);
      await post(v2, { withdrawChangeSummary: 'true' }).expect(400);
    });

    it('withdraw together with a new summary is rejected', async () => {
      await post(v2, {
        withdrawChangeSummary: true,
        changeSummary: 'Chữ mới',
      }).expect(400);
      expect(v2.changeSummary).toMatchObject({
        text: TEXT,
        status: 'confirmed',
      });
    });

    it('withdraw twice is harmless', async () => {
      await withdraw(v2).expect(200);
      await withdraw(v2).expect(200);
      await withdraw(v1).expect(200);
      expect(v2.changeSummary.text).toBe(TEXT);
      expect(v1.changeSummary).toBeUndefined();
      expect(notificationModel.docs).toHaveLength(1);
    });

    it('a second withdraw clears the notices the first one missed', async () => {
      notificationModel.updateMany.mockImplementationOnce(() => {
        throw new Error('crash');
      });
      await withdraw(v2).expect(500);
      expect(notificationModel.docs[0].payload.changeSummary).toBe(TEXT);
      await withdraw(v2).expect(200);
      expect(notificationModel.docs[0].payload.changeSummary).toBeNull();
    });
  });

  describe('IDOR through documentId', () => {
    it('returns 404 for GET, confirm, retry and DELETE with a version of another assignment', async () => {
      const other = failedDoc('provider_unavailable', {
        _id: docB,
        assignmentId: assignB,
      });
      await boot([other]);
      const cookie = as(lecturerA);
      const url = `${base(assignA)}/${docB}`;
      await http().get(url).set('Cookie', cookie).expect(404);
      await http()
        .post(`${url}/confirm`)
        .set('Cookie', cookie)
        .send({ protectedIdentifiers: [] })
        .expect(404);
      await http().post(`${url}/retry`).set('Cookie', cookie).expect(404);
      await http().delete(url).set('Cookie', cookie).expect(404);
      expect(documentModel.docs).toHaveLength(1);
      expect(documentModel.docs[0].ingestStatus).toBe('failed');
      expect(assignmentModel.docs[0].currentSpecId).toBeNull();
      expect(ai.requests).toHaveLength(0);
    });
  });

  describe('retry', () => {
    it.each(['provider_unavailable', 'attempts_exhausted', 'internal_error'])(
      'resends a version that failed with %s',
      async (code) => {
        const doc = failedDoc(code);
        const oldJobId = doc.ingestJobId;
        await boot([doc]);
        const res = await http()
          .post(`${base()}/${doc._id}/retry`)
          .set('Cookie', as(lecturerA))
          .expect(200);
        expect(res.body.ingestStatus).toBe('queued');
        expect(res.body.ingestError).toBeNull();
        expect(ingestionRequests()).toHaveLength(1);
        expect(ingestionRequests()[0].json.documentId).toBe(String(doc._id));
        expect(documentModel.docs[0].ingestJobId).not.toBe(oldJobId);
      },
    );

    it('requires the LLM consent', async () => {
      await boot([failedDoc('provider_unavailable')]);
      for (const user of app.get(getModelToken(User.name)).docs) {
        user.llmConsentAt = null;
      }
      const res = await http()
        .post(`${base()}/${documentModel.docs[0]._id}/retry`)
        .set('Cookie', as(lecturerA))
        .expect(409);
      expect(res.body).toEqual(err(409, 'llm_consent_required'));
      expect(ai.requests).toHaveLength(0);
      expect(documentModel.docs[0].ingestStatus).toBe('failed');
    });

    it('refuses an error that belongs to the file itself', async () => {
      const doc = failedDoc('no_text_layer');
      await boot([doc]);
      const res = await http()
        .post(`${base()}/${doc._id}/retry`)
        .set('Cookie', as(lecturerA))
        .expect(409);
      expect(res.body).toEqual(err(409, 'spec_not_retryable'));
      expect(ai.requests).toHaveLength(0);
    });

    it('refuses a ready version', async () => {
      const doc = readyDoc();
      await boot([doc]);
      const res = await http()
        .post(`${base()}/${doc._id}/retry`)
        .set('Cookie', as(lecturerA))
        .expect(409);
      expect(res.body).toEqual(err(409, 'spec_not_retryable'));
    });

    it('answers 503 and keeps the old error when ai-api is down', async () => {
      const doc = failedDoc('provider_unavailable');
      await boot([doc]);
      aiHandler = (req, res) => sendJson(res, 503, {});
      const res = await http()
        .post(`${base()}/${doc._id}/retry`)
        .set('Cookie', as(lecturerA))
        .expect(503);
      expect(res.body).toEqual(err(503, 'ai_unavailable'));
      expect(documentModel.docs[0].ingestStatus).toBe('failed');
      expect(documentModel.docs[0].ingestError.code).toBe(
        'provider_unavailable',
      );
    });

    it('rejects a student with 403', async () => {
      const doc = failedDoc('provider_unavailable');
      await boot([doc]);
      await http()
        .post(`${base()}/${doc._id}/retry`)
        .set('Cookie', as(student))
        .expect(403);
    });
  });

  describe('permissions on every route', () => {
    it('answers 403 to students and other lecturers, 401 without a cookie', async () => {
      const doc = readyDoc();
      await boot([doc]);
      const routes: [string, string][] = [
        ['get', base()],
        ['get', `${base()}/${doc._id}`],
        ['get', `${base()}/${doc._id}/diff`],
        ['post', `${base()}/${doc._id}/confirm`],
        ['post', `${base()}/${doc._id}/retry`],
        ['delete', `${base()}/${doc._id}`],
      ];
      for (const [method, url] of routes) {
        await http()[method](url).expect(401);
        await http()[method](url).set('Cookie', as(student)).expect(403);
        await http()[method](url).set('Cookie', as(lecturerB)).expect(403);
      }
      expect(documentModel.docs).toHaveLength(1);
      expect(ai.requests).toHaveLength(0);
    });
  });

  describe('contract F7', () => {
    it('matches browser-contract/spec-version-detail.json and calls no ai-api for a ready version', async () => {
      const f7 = readContractJson('browser-contract/spec-version-detail.json');
      const f8Assignment = assignmentSeed(
        '665f00000000000000000201',
        lecturerA.userId,
        {
          currentSpecId: f7.documentId,
          protectedIdentifiers: f7.protectedIdentifiers,
        },
      );
      const doc = readyDoc({
        _id: f7.documentId,
        assignmentId: f8Assignment._id,
        version: f7.version,
        format: f7.format,
        filename: f7.filename,
        size: f7.size,
        language: f7.language,
        ingestWarnings: f7.ingestWarnings,
        ingestSummary: f7.ingestSummary,
        createdAt: new Date(f7.createdAt),
      });
      await boot([doc], [f8Assignment]);
      const res = await http()
        .get(`/assignments/${f8Assignment._id}/spec-versions/${f7.documentId}`)
        .set('Cookie', as(admin))
        .expect(200);
      expect(res.body).toEqual(f7);
      expect(ai.requests).toHaveLength(0);
    });

    it('builds the F7 ingestSummary from F2 through the job mapping', async () => {
      const f7 = readContractJson('browser-contract/spec-version-detail.json');
      const f2 = readContractJson<JobView>('ai-contract/job-succeeded.json');
      const doc = queuedDoc({ _id: f2.documentId, ingestJobId: f2.jobId });
      await boot([doc]);
      jobViews.set(f2.jobId, f2);
      const res = await http()
        .get(`${base()}/${doc._id}`)
        .set('Cookie', as(lecturerA))
        .expect(200);
      expect(res.body.ingestSummary).toEqual(f7.ingestSummary);
      expect(res.body.ingestWarnings).toEqual(f7.ingestWarnings);
    });
  });
});
