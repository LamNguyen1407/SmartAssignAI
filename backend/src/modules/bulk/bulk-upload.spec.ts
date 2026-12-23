import { Logger } from '@nestjs/common';
import mongoose, { Connection, Model } from 'mongoose';
import { hmacRef } from 'src/common/hmac-ref';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import {
  bootAssessmentApp,
  submissionSeed,
} from '../../../test/helpers/assessment-app';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { fakeModel } from '../../../test/helpers/fake-model';
import { makeZip } from '../../../test/helpers/make-zip';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { STUDENT_REF_SECRET } from '../../../test/helpers/submission-app';
import { SubmissionService } from '../submission/submission.service';
import { BulkUploadService, bulkStudentRef } from './bulk-upload.service';

const FILE = 'charging.cpp';
const FIRST = '0000001_Sinh_Vien_Mau';
const classZip = (codes: Record<string, string>) =>
  makeZip(
    Object.fromEntries(
      Object.entries(codes).map(([label, code]) => [`${label}/${FILE}`, code]),
    ),
  );
const TWO = { [FIRST]: 'int a;', 'sv-02': 'int b;' };

let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;
let logged: string[] = [];

const boot = async (opts?: Parameters<typeof bootAssessmentApp>[1]) => {
  ctx = await bootAssessmentApp({}, opts);
  logged = []; // bỏ các dòng Nest ghi lúc khởi động
};
const upload = async (
  codes: Record<string, string> | Buffer,
  llmReviewAllowed = false,
) =>
  ctx.app
    .get(BulkUploadService)
    .upload(
      ctx.lecturer,
      await ctx.assignmentModel.findById(ctx.assignmentId),
      Buffer.isBuffer(codes) ? codes : classZip(codes),
      llmReviewAllowed,
      'req-1',
    );
const sent = () => ctx.requestsTo('/v1/assessments').map((r) => r.json);
const docs = (): any[] => ctx.submissionModel.docs;
const counts = ({ created, reused }: { created: number; reused: number }) => ({
  created,
  reused,
});

beforeEach(() => {
  for (const level of ['error', 'warn', 'log'] as const) {
    jest
      .spyOn(Logger.prototype, level)
      .mockImplementation((line: unknown) => void logged.push(String(line)));
  }
});
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
  jest.restoreAllMocks();
});

describe('bulkStudentRef', () => {
  it('depends on the assignment and the folder name, apart from the refs of students', () => {
    const ref = bulkStudentRef('a1', 'sv-01', 'secret');
    expect(ref).toBe(hmacRef('secret', 'a1:bulk:sv-01'));
    expect(ref).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});

describe('BulkUploadService.upload', () => {
  it('creates and sends one submission per folder without its name', async () => {
    await boot();
    const result = await upload(TWO);
    expect(result).toEqual({
      created: 2,
      reused: 0,
      skipped: [],
      submissionIds: docs().map((doc) => String(doc._id)),
    });
    expect(docs()[0]).toMatchObject({
      assignmentId: ctx.assignmentId,
      mode: 'assessment',
      source: 'bulk',
      studentRef: bulkStudentRef(ctx.assignmentId, FIRST, STUDENT_REF_SECRET),
      studentLabel: FIRST,
      uploadedBy: ctx.lecturer.userId,
      llmReviewAllowed: false,
      snapshot: { mode: 'assessment', llmReviewAllowed: false },
      status: 'queued',
      jobId: expect.any(String),
    });
    expect(sent()).toHaveLength(2);
    for (const [i, request] of sent().entries()) {
      expect(request).toMatchObject({
        submissionId: result.submissionIds[i],
        mode: 'assessment',
        llmReviewAllowed: false,
        files: [{ name: FILE, size: 6 }],
      });
      expect(ctx.storage.files.get(request.files[0].storageId)).toEqual(
        Buffer.from(Object.values(TWO)[i]),
      );
    }
    for (const text of [JSON.stringify(sent()), logged.join('\n')]) {
      expect(text).not.toContain('Sinh_Vien_Mau');
      expect(text).not.toContain('0000001');
      expect(text).not.toContain('sv-02');
    }
    expect(logged).toEqual([
      expect.stringMatching(
        new RegExp(
          `assignmentId=${ctx.assignmentId} created=2 reused=0 skipped=0$`,
        ),
      ),
    ]);
  });

  it('sends the numbers of the lines that identify the student, not their text', async () => {
    await boot();
    const code = [
      'int a;',
      '// 0000001',
      '// Họ tên: Sinh Viên Mẫu',
      '// MSSV: 9',
      '// sinh vien mau viet',
    ].join('\n');
    await upload({ [FIRST]: code, 'sv-02': 'int b;' }, true);
    const lines = { [FILE]: [2, 3, 4, 5] };
    expect(docs()[0].redactedLines).toEqual(lines);
    expect(sent()[0]).toMatchObject({
      llmReviewAllowed: true,
      redactedLines: lines,
    });
    expect(sent()[1].redactedLines).toEqual({});
    const [{ body }] = ctx.requestsTo('/v1/assessments');
    expect(body).not.toContain('Sinh Viên Mẫu');
    expect(body).not.toContain(FIRST);
  });

  it('hides the name of a folder written without separators', async () => {
    await boot();
    const code = 'int a;\n// Author: Nguyễn Văn Mẫu\n// Nguyen Van Mau';
    await upload({ '0000001_NguyenVanMau': code }, true);
    expect(sent()[0].redactedLines).toEqual({ [FILE]: [2, 3] });
  });

  it('reuses what did not change when the class is uploaded again', async () => {
    await boot();
    const first = await upload(TWO);
    const again = await upload(TWO);
    expect(again).toEqual({ ...first, created: 0, reused: 2 });
    expect(ctx.storage.files.size).toBe(2);

    const changed = await upload({ ...TWO, 'sv-02': 'int c;' });
    expect(counts(changed)).toEqual({ created: 1, reused: 1 });
    expect(docs()).toHaveLength(3);
    expect(docs()[2].studentRef).toBe(docs()[1].studentRef);
    expect(changed.submissionIds).toEqual([
      first.submissionIds[0],
      docs()[2]._id,
    ]);
    // Trở lại nội dung đầu: phải thành bài mới nhất.
    expect(counts(await upload(TWO))).toEqual({ created: 1, reused: 1 });
    expect(sent()).toHaveLength(4);
  });

  it('creates new submissions when the lecturer allows the LLM afterwards', async () => {
    await boot();
    await upload(TWO);
    expect(counts(await upload(TWO, true))).toEqual({ created: 2, reused: 0 });
  });

  it('takes a failed submission again', async () => {
    await boot();
    await upload(TWO);
    docs()[0].status = 'failed';
    expect(counts(await upload(TWO))).toEqual({ created: 1, reused: 1 });
  });

  it('does not mix the class upload with what the student submitted', async () => {
    await boot();
    const studentRef = bulkStudentRef(
      ctx.assignmentId,
      FIRST,
      STUDENT_REF_SECRET,
    );
    await upload(TWO);
    ctx.submissionModel.docs.push(
      submissionSeed({ studentRef, createdAt: new Date('2030-01-01') }),
    );
    expect(counts(await upload(TWO))).toEqual({ created: 0, reused: 2 });
  });

  it('keeps what it created when a later folder fails, and continues on the next upload', async () => {
    await boot();
    const three = { ...TWO, 'sv-03': 'int c;' };
    const save = ctx.storage.save.bind(ctx.storage);
    jest
      .spyOn(ctx.storage, 'save')
      .mockImplementationOnce(save)
      .mockRejectedValueOnce(new Error('storage down'));
    await expect(upload(three)).rejects.toThrow('storage down');
    expect(docs()).toHaveLength(1);
    expect(counts(await upload(three))).toEqual({ created: 2, reused: 1 });
  });

  it('stops calling ai-api at the first sign that it is down', async () => {
    await boot();
    ctx.ai.handler = (req, res) => sendJson(res, 503, {});
    const five = Object.fromEntries(
      [1, 2, 3, 4, 5].map((n) => [`sv-0${n}`, `int a${n};`]),
    );
    const warn = jest.spyOn(Logger.prototype, 'warn').mockClear();
    expect((await upload(five)).created).toBe(5);
    expect(sent()).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(docs().map(({ status, jobId }) => [status, jobId])).toEqual(
      Array(5).fill(['queued', null]),
    );
  });

  it('goes on after ai-api refused one submission', async () => {
    await boot();
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) => {
      ctx.ai.handler = respond;
      sendJson(res, 422, { code: 'invalid_request', message: 'x' });
    };
    expect((await upload(TWO)).created).toBe(2);
    expect(docs().map((doc) => doc.status)).toEqual(['failed', 'queued']);
    expect(sent()).toHaveLength(2);
  });

  it('says which folders it skipped and why', async () => {
    await boot({ bulkLimits: { bulkMaxStudents: 2, bulkMaxFileBytes: 10 } });
    const result = await upload({
      'sv-01': 'int a;',
      'sv-02': 'x'.repeat(11),
      'sv-03': 'int c;',
    });
    expect(result).toEqual({
      created: 1,
      reused: 0,
      skipped: [
        { label: 'sv-02', reason: 'file_too_large' },
        { label: 'sv-03', reason: 'too_many_students' },
      ],
      submissionIds: [docs()[0]._id],
    });
    expect(logged.join('\n')).toContain('skipped=2');
  });

  it.each<[string, Parameters<typeof boot>[0]]>([
    ['bulkMaxEntries', { bulkLimits: { bulkMaxEntries: 1 } }],
    [
      'bulkMaxUncompressedBytes',
      { bulkLimits: { bulkMaxUncompressedBytes: 11 } },
    ],
  ])('applies %s and creates nothing', async (_, opts) => {
    await boot(opts);
    await expect(upload(TWO)).rejects.toMatchObject({
      code: 'zip_limits_exceeded',
    });
    expect(docs()).toHaveLength(0);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('answers assessment_not_ready before it looks at the zip', async () => {
    await boot();
    ctx.criterionModel.docs.length = 0;
    await expect(upload(Buffer.from('not a zip'))).rejects.toMatchObject({
      response: { statusCode: 409, code: 'assessment_not_ready' },
    });
  });
});

describeMongo('BulkUploadService on MongoDB', (uri) => {
  let connection: Connection;
  let submissions: Model<Submission>;

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(uri, { dbName: randomDbName() })
      .asPromise();
    submissions = connection.model<Submission>(
      Submission.name,
      SubmissionSchema as any,
    );
    await submissions.init();
  }, 30000);
  beforeEach(async () => {
    await submissions.deleteMany({});
    await boot({ models: { submission: submissions, quota: fakeModel() } });
  });
  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  // Lần lưu file đầu tiên đợi lần thứ hai: cả hai lượt tải đã thấy "chưa có bài nào".
  const meetAtFirstSave = () => {
    const save = ctx.storage.save.bind(ctx.storage);
    let arrived: () => void;
    const second = new Promise<void>((resolve) => (arrived = resolve));
    jest
      .spyOn(ctx.storage, 'save')
      .mockImplementationOnce(async (...args) => {
        await second;
        return save(...args);
      })
      .mockImplementationOnce((...args) => {
        arrived();
        return save(...args);
      });
  };

  it('creates each submission once when the same zip is uploaded twice at once', async () => {
    meetAtFirstSave();
    const results = await Promise.all([upload(TWO), upload(TWO)]);
    expect(results[0].created + results[1].created).toBe(2);
    expect(results[0].reused + results[1].reused).toBe(2);
    expect(results[0].submissionIds).toEqual(results[1].submissionIds);
    expect(await submissions.countDocuments()).toBe(2);
    expect(ctx.storage.files.size).toBe(2);
    expect(sent()).toHaveLength(2);
  });

  it('takes the folder again when the parallel winner failed meanwhile', async () => {
    const service = ctx.app.get(SubmissionService);
    const store = service.store.bind(service);
    jest.spyOn(service, 'store').mockImplementationOnce(async (...args) => {
      await store(...args); // lượt tải kia thắng
      return store(...args).catch(async (error) => {
        await submissions.updateMany(
          {},
          { $set: { status: 'failed', dedupeKey: null } },
        );
        throw error;
      });
    });
    const result = await upload({ 'sv-01': 'int a;' });
    expect(counts(result)).toEqual({ created: 1, reused: 0 });
    const [created] = await submissions.find({ status: 'queued' });
    expect(result.submissionIds).toEqual([String(created._id)]);
    expect(await submissions.countDocuments()).toBe(2);
  });

  it('keeps both versions when two different zips are uploaded at once', async () => {
    meetAtFirstSave();
    const results = await Promise.all([
      upload({ 'sv-01': 'int a;' }),
      upload({ 'sv-01': 'int b;' }),
    ]);
    expect(results.map(counts)).toEqual(
      Array(2).fill({ created: 1, reused: 0 }),
    );
    expect(await submissions.countDocuments()).toBe(2);
  });

  it('takes A, B, then A as three submissions', async () => {
    for (const code of ['int a;', 'int b;', 'int a;']) {
      expect(counts(await upload({ 'sv-01': code }))).toEqual({
        created: 1,
        reused: 0,
      });
    }
  });
});
