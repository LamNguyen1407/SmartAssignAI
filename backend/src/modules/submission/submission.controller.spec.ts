import { Logger } from '@nestjs/common';
import * as request from 'supertest';
import { hmacRef } from 'src/common/hmac-ref';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import { assignmentSeed } from '../../../test/helpers/check-config-app';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId, query } from '../../../test/helpers/fake-model';
import {
  bootSubmissionApp,
  STUDENT_REF_SECRET,
  SUBMIT_FILE_MAX_BYTES,
} from '../../../test/helpers/submission-app';

type Files = [name: string, content: string | Buffer][];

const COMMAND = 'g++ -o charging main.cpp charging.cpp';
const GOOD: Files = [
  ['charging.cpp', 'int f() { return 1; }\n'],
  ['charging.h', '#pragma once\n'],
];

describe('POST /assignments/:id/submissions', () => {
  let ctx: Awaited<ReturnType<typeof bootSubmissionApp>>;
  let logged: string[];

  const assignA = newId();
  const starterId = newId();
  const student = { userId: newId(), role: Role.USER };
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const seedA = (fields: object = {}) =>
    assignmentSeed({
      _id: assignA,
      courseId: newId(),
      lecturerIds: [lecturer.userId],
      compileCommand: COMMAND,
      submitFiles: ['charging.cpp', 'charging.h'],
      currentStarterId: starterId,
      ...fields,
    });
  const starter = {
    _id: starterId,
    kind: 'starter',
    filename: 'initial.zip',
    storageId: newId(),
  };
  const group = {
    _id: newId(),
    assignmentId: assignA,
    name: 'Ví dụ trong đề',
    visibility: 'public',
    kind: 'io',
    compileCommand: null,
    compare: 'trim',
    storageId: newId(),
  };

  const boot = async (
    fields: object = {},
    opts: Parameters<typeof bootSubmissionApp>[1] = {},
  ) => {
    ctx = await bootSubmissionApp(
      { assignments: [seedA(fields)], documents: [starter], groups: [group] },
      opts,
    );
  };
  const submit = (
    files: Files = GOOD,
    { who = student, mode = 'self_check', id = assignA } = {},
  ) => {
    const req = request(ctx.app.getHttpServer())
      .post(`/assignments/${id}/submissions`)
      .set('Cookie', authCookie(who))
      .field('mode', mode);
    for (const [name, content] of files) {
      req.attach('files', Buffer.from(content as string), name);
    }
    return req;
  };
  const usedRuns = () =>
    ctx.quotaModel.docs.reduce((sum: number, doc: any) => sum + doc.count, 0);
  const assessments = () => ctx.requestsTo('/v1/assessments');

  beforeEach(() => {
    logged = [];
    for (const level of ['error', 'warn', 'log'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((line: unknown) => void logged.push(String(line)));
    }
  });
  afterEach(async () => {
    await ctx.close();
    jest.restoreAllMocks();
  });

  it('stores the submission and sends one job built from its snapshot', async () => {
    await boot();
    const res = await submit().expect(201);
    expect(res.body).toMatchObject({
      id: expect.any(String),
      assignmentId: assignA,
      mode: 'self_check',
      source: 'student',
      status: 'queued',
      stage: null,
      checkResult: null,
      error: null,
      reused: false,
    });
    expect(res.body.files).toEqual([
      {
        name: 'charging.cpp',
        size: 22,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
      {
        name: 'charging.h',
        size: 13,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
    for (const secret of [
      'studentRef',
      'snapshot',
      'storageId',
      'uploadedBy',
      'jobId',
    ]) {
      expect(JSON.stringify(res.body)).not.toContain(secret);
    }

    expect(assessments()).toHaveLength(1);
    const sent = assessments()[0].json;
    expect(sent).toEqual({
      submissionId: res.body.id,
      assignmentId: assignA,
      mode: 'self_check',
      studentRef: hmacRef(STUDENT_REF_SECRET, `${assignA}:${student.userId}`),
      files: res.body.files.map((file: object) => ({
        ...file,
        storageId: expect.any(String),
      })),
      starter: { storageId: starter.storageId, filename: 'initial.zip' },
      compileCommand: COMMAND,
      submitFiles: ['charging.cpp', 'charging.h'],
      rules: { allowedIncludes: [], bannedPatterns: [] },
      testGroups: [
        {
          groupId: group._id,
          name: group.name,
          visibility: 'public',
          kind: 'io',
          compileCommand: COMMAND,
          compare: 'trim',
          storageId: group.storageId,
        },
      ],
    });
    expect(
      ctx.storage.files.get(sent.files[0].storageId).toString('utf8'),
    ).toBe(GOOD[0][1]);
    expect(ctx.storage.metadata.get(sent.files[0].storageId)).toEqual({
      filename: 'charging.cpp',
      assignmentId: assignA,
      kind: 'submission',
    });
    expect(ctx.submissionModel.docs[0]).toMatchObject({
      uploadedBy: student.userId,
      jobId: expect.any(String),
      dedupeKey: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(usedRuns()).toBe(1);
  });

  it('returns the earlier submission for the same content', async () => {
    await boot();
    const first = await submit().expect(201);
    const again = await submit([...GOOD].reverse()).expect(200);
    expect(again.body).toEqual({ ...first.body, reused: true });
    // Id viết hoa vẫn là cùng một bài tập lớn (MongoDB nhận cả hai cách viết, model giả thì không).
    ctx.assignmentModel.findById.mockReturnValueOnce(
      query(ctx.assignmentModel.docs[0]),
    );
    await submit(GOOD, { id: assignA.toUpperCase() }).expect(200);
    expect(usedRuns()).toBe(1);
    expect(assessments()).toHaveLength(1);
    expect(ctx.storage.files.size).toBe(2);
  });

  it('runs again for other content, another student or a changed configuration', async () => {
    await boot();
    await submit().expect(201);
    await submit([GOOD[0], ['charging.h', '// khác\n']]).expect(201);
    await submit(GOOD, {
      who: { userId: newId(), role: Role.USER },
    }).expect(201);
    ctx.assignmentModel.docs[0].compileCommand = 'g++ -o b charging.cpp';
    await submit().expect(201);
    expect(assessments()).toHaveLength(4);
  });

  it('accepts the same content again after the earlier submission failed', async () => {
    await boot();
    const first = await submit().expect(201);
    Object.assign(ctx.submissionModel.docs[0], {
      status: 'failed',
      dedupeKey: null,
    });
    const second = await submit().expect(201);
    expect(second.body.id).not.toBe(first.body.id);
    expect(second.body.reused).toBe(false);
  });

  const expectNothingUsed = () => {
    expect(usedRuns()).toBe(0);
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.submissionModel.docs).toHaveLength(0);
    expect(assessments()).toHaveLength(0);
  };

  it.each<[string, Files, string, string]>([
    ['invalid_mode', GOOD, 'grading', ''],
    ['missing_files', [GOOD[0]], 'self_check', 'charging.h'],
    ['missing_files', [], 'self_check', 'charging.cpp, charging.h'],
    ['unexpected_file', [...GOOD, ['x.cpp', 'x']], 'self_check', 'x.cpp'],
    ['duplicate_file', [...GOOD, GOOD[0]], 'self_check', 'charging.cpp'],
    ['empty_file', [GOOD[0], ['charging.h', '']], 'self_check', 'charging.h'],
    // Tên lạ báo trước mọi lỗi khác của danh sách file.
    ['unexpected_file', [['x.cpp', '']], 'self_check', 'x.cpp'],
  ])('answers 400 %s and uses nothing', async (code, files, mode, part) => {
    await boot();
    const res = await submit(files, { mode }).expect(400);
    expect(res.body).toEqual({
      statusCode: 400,
      code,
      message: expect.stringContaining(part),
    });
    expectNothingUsed();
  });

  it.each([{ compileCommand: null }, { submitFiles: [] }])(
    'answers 409 self_check_not_configured for %j',
    async (fields) => {
      await boot(fields);
      const res = await submit().expect(409);
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'self_check_not_configured',
        message: expect.any(String),
      });
      expectNothingUsed();
    },
  );

  it('accepts a file of exactly the limit and answers 413 one byte above', async () => {
    await boot();
    const sized = (bytes: number): Files => [
      ['charging.cpp', 'x'.repeat(bytes)],
      GOOD[1],
    ];
    await submit(sized(SUBMIT_FILE_MAX_BYTES + 1)).expect(413);
    expectNothingUsed();
    await submit(sized(SUBMIT_FILE_MAX_BYTES)).expect(201);
  });

  it('refuses a field name that is a path', async () => {
    await boot();
    const { body } = await request(ctx.app.getHttpServer())
      .post(`/assignments/${assignA}/submissions`)
      .set('Cookie', authCookie({ userId: newId(), role: Role.USER }))
      .field('mode[a]', 'self_check')
      .attach('files', Buffer.from('x'), 'charging.cpp')
      .expect(400);
    expect(body.message).toBe('Field name nesting too deep');
    expectNothingUsed();
  });

  it('answers 404 for a draft assignment to a student and 401 without a cookie', async () => {
    await boot({ status: 'draft' });
    await submit().expect(404);
    await request(ctx.app.getHttpServer())
      .post(`/assignments/${assignA}/submissions`)
      .expect(401);
    expectNothingUsed();
  });

  it('answers 429 when the runs of the day are used, but not to the lecturer', async () => {
    await boot(
      {},
      { dailyQuota: 1, clock: () => new Date('2026-12-11T10:00:00Z') },
    );
    await submit().expect(201);
    const other: Files = [GOOD[0], ['charging.h', '// khác\n']];
    const res = await submit(other).expect(429);
    expect(res.body).toEqual({
      statusCode: 429,
      code: 'self_check_quota_exceeded',
      message: expect.stringContaining('1 lượt'),
      limit: 1,
      resetAt: '2026-12-11T17:00:00.000Z',
    });
    expect(ctx.storage.files.size).toBe(2);
    // Hết lượt vẫn xem lại được bài trùng nội dung.
    await submit().expect(200);

    await submit(GOOD, { who: lecturer }).expect(201);
    await submit(other, { who: lecturer }).expect(201);
    expect(usedRuns()).toBe(1);
  });

  it('keeps the submission queued when ai-api is down', async () => {
    await boot();
    ctx.ai.handler = (req, res) => sendJson(res, 503, {});
    const res = await submit().expect(201);
    expect(res.body.status).toBe('queued');
    expect(ctx.submissionModel.docs[0].jobId).toBeNull();
    expect(usedRuns()).toBe(1);
    const line = logged.find((l) => l.includes('submissionId='));
    expect(line).toContain(res.body.id);
    expect(line).not.toMatch(/T{40}|charging/);
  });

  it('fails the submission and gives the run back when ai-api refuses it', async () => {
    await boot();
    ctx.ai.handler = (req, res) =>
      sendJson(res, 422, { code: 'invalid_request', message: 'x' });
    const res = await submit().expect(201);
    expect(res.body).toMatchObject({
      status: 'failed',
      error: { code: 'internal_error', message: expect.any(String) },
    });
    expect(ctx.submissionModel.docs[0].dedupeKey).toBeNull();
    expect(usedRuns()).toBe(0);
  });

  it('gives the run back and removes the files when saving fails', async () => {
    await boot();
    const save = ctx.storage.save.bind(ctx.storage);
    jest
      .spyOn(ctx.storage, 'save')
      .mockImplementationOnce(save)
      .mockRejectedValueOnce(new Error('storage down'));
    await submit().expect(500);
    expectNothingUsed();

    ctx.submissionModel.create.mockRejectedValueOnce(new Error('db down'));
    await submit().expect(500);
    expectNothingUsed();
  });

  it('submits again when the winner of the race has already failed', async () => {
    await boot();
    ctx.submissionModel.create.mockRejectedValueOnce(
      Object.assign(new Error('E11000'), {
        code: 11000,
        keyPattern: { dedupeKey: 1 },
      }),
    );
    const res = await submit().expect(201);
    expect(res.body.reused).toBe(false);
    expect(usedRuns()).toBe(1);
    expect(ctx.storage.files.size).toBe(2);
  });
});
