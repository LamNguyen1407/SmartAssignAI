import { Logger } from '@nestjs/common';
import * as request from 'supertest';
import { hmacRef } from 'src/common/hmac-ref';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import {
  assessmentSeed,
  studentSeed,
} from '../../../test/helpers/assessment-seed';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootSubmissionApp,
  STUDENT_REF_SECRET,
} from '../../../test/helpers/submission-app';
import { LLM_CONSENT_VERSION } from '../me/consent.service';

const F1 = readContractJson(
  'ai-contract/assessment-request-assessment-mode.json',
);
const SUCCEEDED = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);

const CODE_A = [
  '// Họ tên: Sinh Viên Mẫu',
  '// 0000001',
  'int f() { return 1; }',
  '',
].join('\n');
const CODE_B = 'int f() { return 2; }\n';
const CODE_C = 'int f() { return 3; }\n';

describe('POST /assignments/:id/submissions, mode=assessment', () => {
  let ctx: Awaited<ReturnType<typeof bootSubmissionApp>>;
  let logged: string[];

  const lecturer = { userId: newId(), role: Role.LECTURE };
  const assignA = F1.assignmentId;
  let seed: ReturnType<typeof assessmentSeed>;
  const student = { userId: newId(), role: Role.USER };
  const other = { userId: newId(), role: Role.USER };

  const boot = async (
    change: Partial<ReturnType<typeof assessmentSeed>> = {},
    opts: Parameters<typeof bootSubmissionApp>[1] = {},
    consent: object = {},
  ) => {
    ctx = await bootSubmissionApp(
      {
        ...seed,
        ...change,
        users: [
          studentSeed({ _id: student.userId, ...consent }),
          studentSeed({ _id: other.userId }),
        ],
      },
      opts,
    );
  };
  const submit = (
    content: string | Buffer = CODE_A,
    { who = student, id = assignA, mode = 'assessment' } = {},
  ) =>
    request(ctx.app.getHttpServer())
      .post(`/assignments/${id}/submissions`)
      .set('Cookie', authCookie(who))
      .field('mode', mode)
      .attach(
        'files',
        typeof content === 'string' ? Buffer.from(content) : content,
        'charging.cpp',
      );
  const read = (id: string, who = student) =>
    request(ctx.app.getHttpServer())
      .get(`/submissions/${id}`)
      .set('Cookie', authCookie(who));
  const sent = () => ctx.requestsTo('/v1/assessments').map((r) => r.json);
  const docs = (): any[] => ctx.submissionModel.docs;
  // ai-api báo job của bài nộp thứ `index` đang ở trạng thái `fields`.
  const reportJob = (index: number, fields: object) => {
    const { _id, jobId } = docs()[index];
    ctx.jobs.set(jobId, {
      ...SUCCEEDED,
      jobId,
      submissionId: _id,
      ...fields,
    });
  };
  const running = { status: 'running', stage: 'tests', result: null };
  const failed = {
    status: 'failed',
    stage: 'tests',
    result: null,
    error: { code: 'invalid_test_group', message: 'hidden-io: hỏng' },
  };

  beforeEach(() => {
    seed = assessmentSeed({ lecturerIds: [lecturer.userId] });
    logged = [];
    for (const level of ['error', 'warn', 'log'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((line: unknown) => void logged.push(String(line)));
    }
  });
  afterEach(async () => {
    // Mọi lần nộp đánh giá không đụng tới lượt tự kiểm tra (D22).
    expect(ctx.quotaModel.docs).toEqual([]);
    await ctx.close();
    jest.restoreAllMocks();
  });

  const expectNothingStored = () => {
    expect(docs()).toHaveLength(0);
    expect(ctx.storage.files.size).toBe(0);
    expect(sent()).toHaveLength(0);
  };

  it.each([
    ['never consented', { llmConsentAt: null, llmConsentVersion: null }],
    [
      'consented to the version before',
      { llmConsentVersion: LLM_CONSENT_VERSION - 1 },
    ],
  ])('answers llm_consent_required to a student who %s', async (_, consent) => {
    await boot({}, {}, consent);
    const res = await submit().expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'llm_consent_required',
      message: expect.any(String),
    });
    expectNothingStored();
  });

  it('stores the submission and sends the whole snapshot without the identity of the student', async () => {
    await boot();
    const res = await submit().expect(201);
    expect(res.body).toMatchObject({
      id: expect.any(String),
      assignmentId: assignA,
      mode: 'assessment',
      source: 'student',
      status: 'queued',
      stage: null,
      checkResult: null,
      error: null,
      reused: false,
    });

    const [stored] = docs();
    expect(stored).toMatchObject({
      mode: 'assessment',
      source: 'student',
      uploadedBy: student.userId,
      studentRef: hmacRef(STUDENT_REF_SECRET, `${assignA}:${student.userId}`),
      studentLabel: 'Sinh Viên Mẫu',
      llmReviewAllowed: true,
      redactedLines: { 'charging.cpp': [1, 2] },
      jobId: expect.any(String),
    });
    expect(sent()).toEqual([
      {
        ...F1,
        submissionId: stored._id,
        studentRef: stored.studentRef,
        files: [
          {
            name: 'charging.cpp',
            size: Buffer.byteLength(CODE_A),
            sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
            storageId: [...ctx.storage.files.keys()][0],
          },
        ],
      },
    ]);

    const [{ body, headers }] = ctx.requestsTo('/v1/assessments');
    expect(headers['x-request-id']).toEqual(expect.any(String));
    for (const secret of [
      'Sinh Viên Mẫu',
      student.userId,
      'svmau01',
      '0000001@',
    ]) {
      expect(body).not.toContain(secret);
      expect(logged.join('\n')).not.toContain(secret);
    }
    for (const key of ['studentLabel', 'redactedLines', 'hidden-io']) {
      expect(JSON.stringify(res.body)).not.toContain(key);
    }
  });

  // Dòng cuối của file UTF-16 chỉ có byte 0 còn lại của ký tự xuống dòng.
  it.each([
    ['UTF-16', Buffer.from(`\ufeff${CODE_A}`, 'utf16le'), [1, 2, 3, 4]],
    [
      'a single-byte code page',
      Buffer.from(
        'int a;\n// H\xf2 t\xean: Sinh Vi\xean M\xe2u\nint b;\n',
        'latin1',
      ),
      [2],
    ],
  ])('hides the identity in a file saved as %s', async (_, bytes, lines) => {
    await boot();
    await submit(bytes).expect(201);
    expect(sent()).toMatchObject([
      { redactedLines: { 'charging.cpp': lines } },
    ]);
  });

  it('answers the latest submission again for the same content', async () => {
    await boot();
    const first = await submit().expect(201);
    const second = await submit().expect(200);
    expect(second.body).toEqual({ ...first.body, reused: true });
    expect(sent()).toHaveLength(1);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('takes A, B, then A as three submissions', async () => {
    await boot();
    const ids = [];
    for (const [i, code] of [CODE_A, CODE_B, CODE_A].entries()) {
      ids.push((await submit(code).expect(201)).body.id);
      reportJob(i, {});
    }
    expect(new Set(ids).size).toBe(3);
  });

  it('takes the same content again after a weight changed', async () => {
    await boot();
    const first = await submit().expect(201);
    reportJob(0, {});
    ctx.criterionModel.docs[0].weight = 3;
    const second = await submit().expect(201);
    expect(second.body.id).not.toBe(first.body.id);
    expect(sent()[1].criteria[0].weight).toBe(3);
  });

  it('keeps a submission ai-api could not take and sends the same request later', async () => {
    await boot();
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) => sendJson(res, 503, {});
    const res = await submit().expect(201);
    expect(res.body.status).toBe('queued');
    expect(docs()[0].jobId).toBeNull();
    // Cấu hình đổi sau lúc nộp không được lẫn vào lần gửi lại.
    ctx.criterionModel.docs[0].weight = 9;
    ctx.userModel.docs[0].name = 'Tên Khác';

    ctx.ai.handler = respond;
    await read(res.body.id).expect(200);
    await read(res.body.id).expect(200);
    const requests = sent();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[1].redactedLines).toEqual({ 'charging.cpp': [1, 2] });
  });

  // Lần gửi lại dừng ở bài đầu tiên ai-api không nhận, nên một bài quá lớn sẽ chặn cả lớp.
  it('sends the rest of the class after a submission of nothing but hidden lines', async () => {
    const bodyLimit = 6 * 1024 * 1024; // như `ai/app/auth.py`
    const names = ['a.cpp', 'b.cpp', 'c.cpp', 'd.cpp'];
    const [assignment] = seed.assignments;
    await boot(
      { assignments: [{ ...assignment, submitFiles: names }] },
      { submitFileMaxBytes: 262144 },
    );
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) => sendJson(res, 503, {});
    const send = (who: typeof student, files: string[], content: string) =>
      files.reduce(
        (req, name) => req.attach('files', Buffer.from(content), name),
        request(ctx.app.getHttpServer())
          .post(`/assignments/${assignA}/submissions`)
          .set('Cookie', authCookie(who))
          .field('mode', 'assessment'),
      );
    await send(student, names, '\n'.repeat(262143) + '\0').expect(201);
    await send(other, names, CODE_B).expect(201);
    expect(docs().map(({ jobId }) => jobId)).toEqual([null, null]);

    ctx.ai.handler = (req, res) =>
      Buffer.byteLength(req.body) > bodyLimit
        ? sendJson(res, 413, {})
        : respond(req, res);
    await request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/submissions?mode=assessment`)
      .set('Cookie', authCookie(lecturer))
      .expect(200);
    expect(docs().map(({ jobId }) => jobId)).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
    const sizes = ctx
      .requestsTo('/v1/assessments')
      .map(({ body }) => Buffer.byteLength(body));
    expect(Math.max(...sizes)).toBeLessThan(bodyLimit / 6);
  });

  it('hides from the student that ai-api refused the submission', async () => {
    await boot();
    const accepted = await submit(CODE_A, { who: other }).expect(201);
    ctx.ai.handler = (req, res) =>
      sendJson(res, 422, { code: 'invalid_request', message: 'x' });
    const res = await submit().expect(201);
    expect(docs()[1]).toMatchObject({
      status: 'failed',
      dedupeKey: null,
      error: { code: 'internal_error' },
    });
    expect(res.body).toEqual({
      ...accepted.body,
      id: res.body.id,
      createdAt: res.body.createdAt,
      updatedAt: res.body.createdAt,
    });
    const again = await submit().expect(201);
    expect(again.body.id).not.toBe(res.body.id);
  });

  it('shows the student the same body at every step of the job', async () => {
    await boot();
    const { reused, ...received } = (await submit().expect(201)).body;
    expect(reused).toBe(false);
    for (const fields of [running, failed]) {
      reportJob(0, fields);
      const res = await read(received.id).expect(200);
      expect(res.body).toEqual({ ...received, reused: false });
    }
    // Giảng viên vẫn cần nguyên văn lỗi.
    expect(docs()[0]).toMatchObject({
      status: 'failed',
      stage: 'tests',
      error: failed.error,
      dedupeKey: null,
    });
  });

  it('never copies the result of an assessment job into the submission', async () => {
    await boot();
    const { id } = (await submit().expect(201)).body;
    reportJob(0, {});
    const res = await read(id).expect(200);
    expect(docs()[0].stage).toBe('done');
    expect(docs()[0].checkResult).toBeNull();
    expect(JSON.stringify(docs()[0])).not.toContain('plate-spaces');
    expect(res.text).not.toContain('hidden-io');
  });

  it('answers 403 to a lecturer and an admin, 404 for an assignment that is not open', async () => {
    await boot({
      assignments: [{ ...seed.assignments[0], status: 'archived' }],
    });
    for (const role of [Role.LECTURE, Role.ADMIN]) {
      const res = await submit(CODE_A, {
        who: { userId: lecturer.userId, role },
      }).expect(403);
      expect(res.body).toEqual({ statusCode: 403, message: 'Forbidden' });
    }
    await submit().expect(404);
    await submit(CODE_A, { id: newId() }).expect(404);
    expectNothingStored();
  });

  it.each<[string, () => Parameters<typeof boot>[0]]>([
    ['no criterion', () => ({ criteria: [] })],
    ['a deleted test group', () => ({ groups: seed.groups.slice(0, 1) })],
    [
      'a deleted outcome',
      () => ({
        assignments: [
          {
            ...seed.assignments[0],
            outcomes: seed.assignments[0].outcomes.slice(1),
          },
        ],
      }),
    ],
    [
      'a deleted course outcome',
      () => ({
        courses: [
          {
            ...seed.courses[0],
            outcomes: seed.courses[0].outcomes.slice(1),
          },
        ],
      }),
    ],
    ['a deleted course', () => ({ courses: [] })],
    [
      '51 criteria',
      () => ({
        criteria: Array.from({ length: 51 }, (_, i) => ({
          ...seed.criteria[0],
          _id: newId(),
          code: `C${i}`,
        })),
      }),
    ],
    [
      'no compile command',
      () => ({
        assignments: [{ ...seed.assignments[0], compileCommand: null }],
      }),
    ],
  ])('answers assessment_not_ready with %s', async (_, change) => {
    await boot(change());
    const res = await submit().expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      code: 'assessment_not_ready',
      message: expect.any(String),
    });
    expectNothingStored();
  });

  it('checks the files like a self check', async () => {
    await boot();
    const res = await submit('').expect(400);
    expect(res.body.code).toBe('empty_file');
    expectNothingStored();
  });

  it('removes the stored files when saving the record fails', async () => {
    await boot();
    ctx.submissionModel.create.mockRejectedValueOnce(new Error('db down'));
    await submit().expect(500);
    expectNothingStored();
  });

  describe('limits', () => {
    it('takes one submission at a time and looks at the job itself', async () => {
      await boot();
      await submit().expect(201);
      reportJob(0, running);
      const res = await submit(CODE_B).expect(409);
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'assessment_in_progress',
        message: expect.any(String),
      });
      expect(ctx.storage.files.size).toBe(1);
      expect(docs()).toHaveLength(1);
      await submit().expect(200);

      reportJob(0, {});
      await submit(CODE_B).expect(201);
    });

    it('waits for a submission that was never sent', async () => {
      await boot();
      ctx.ai.handler = (req, res) => sendJson(res, 503, {});
      await submit().expect(201);
      const res = await submit(CODE_B).expect(409);
      expect(res.body.code).toBe('assessment_in_progress');
    });

    it('stops at the limit, not counting failed or reused submissions', async () => {
      await boot({}, { maxSubmissions: 2 });
      await submit(CODE_C).expect(201);
      reportJob(0, failed);
      await submit(CODE_A).expect(201);
      reportJob(1, {});
      await submit(CODE_A).expect(200);
      await submit(CODE_B).expect(201);
      reportJob(2, {});

      const res = await submit(CODE_C).expect(409);
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'assessment_limit_reached',
        message: expect.stringContaining('2'),
        limit: 2,
      });
      expect(ctx.storage.files.size).toBe(3);
      await submit(CODE_B).expect(200);
    });

    // Một đáp án đổi theo tiến độ là đồng hồ đo thời gian chạy test ẩn (D54).
    it('answers the same at every step of the last submission', async () => {
      await boot({}, { maxSubmissions: 2 });
      await submit(CODE_A).expect(201);
      reportJob(0, {});
      await submit(CODE_B).expect(201);
      const answers = [];
      for (const fields of [null, running, {}]) {
        if (fields) reportJob(1, fields);
        answers.push((await submit(CODE_C).expect(409)).body);
      }
      expect(answers[0].code).toBe('assessment_limit_reached');
      expect(answers).toEqual(Array(3).fill(answers[0]));
      expect(docs()).toHaveLength(2);
    });

    it('gives the last submission back when its job failed', async () => {
      await boot({}, { maxSubmissions: 1 });
      await submit(CODE_A).expect(201);
      reportJob(0, failed);
      await submit(CODE_B).expect(201);
    });

    it('gives the last submission back when ai-api lost its job', async () => {
      await boot({}, { maxSubmissions: 1 });
      const { id } = (await submit(CODE_A).expect(201)).body;
      ctx.jobs.clear();
      const next = await submit(CODE_B).expect(201);
      expect(docs().map((d) => [String(d._id), d.status])).toEqual([
        [id, 'failed'],
        [next.body.id, 'queued'],
      ]);
    });

    it('counts an id written in upper case as the same assignment', async () => {
      await boot({}, { maxSubmissions: 1 });
      await submit(CODE_A).expect(201);
      // MongoDB nhận id viết hoa, model giả thì so từng ký tự.
      const { findById } = ctx.assignmentModel;
      const original = findById.getMockImplementation();
      findById.mockImplementation((id: unknown) =>
        original(String(id).toLowerCase()),
      );
      const id = assignA.toUpperCase();
      expect(id).not.toBe(assignA);
      const res = await submit(CODE_B, { id }).expect(409);
      expect(res.body.code).toBe('assessment_limit_reached');
      expect((await submit(CODE_A, { id }).expect(200)).body.reused).toBe(true);
    });

    it('counts per student and per assignment', async () => {
      const second = {
        ...assessmentSeed({ _id: newId() }).assignments[0],
        courseId: seed.assignments[0].courseId,
      };
      await boot(
        {
          assignments: [seed.assignments[0], second],
          groups: [
            ...seed.groups,
            ...seed.groups.map((group) => ({
              ...group,
              assignmentId: String(second._id),
            })),
          ],
          criteria: [
            ...seed.criteria,
            ...seed.criteria.map((c) => ({
              ...c,
              _id: newId(),
              assignmentId: String(second._id),
            })),
          ],
        },
        { maxSubmissions: 1 },
      );
      await submit().expect(201);
      await submit(CODE_A, { who: other }).expect(201);
      await submit(CODE_A, { id: String(second._id) }).expect(201);
      reportJob(0, {});
      const res = await submit(CODE_B).expect(409);
      expect(res.body.code).toBe('assessment_limit_reached');
    });
  });
});
