import { Logger } from '@nestjs/common';
import * as request from 'supertest';
import { Role } from 'src/model/schemas/user.schema';
import { submissionSeed } from '../../../test/helpers/assessment-app';
import { authCookie } from '../../../test/helpers/auth';
import { assignmentSeed } from '../../../test/helpers/check-config-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import { bootSubmissionApp } from '../../../test/helpers/submission-app';

const LIST = readContractJson('browser-contract/submission-list.json');
const SUCCEEDED = readContractJson('ai-contract/job-assessment-succeeded.json');
const ASSESSED = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);
const FAILED = readContractJson('ai-contract/job-assessment-failed.json');
const REQUEST = readContractJson('ai-contract/assessment-request.json');

describe('GET /assignments/:id/submissions', () => {
  let ctx: Awaited<ReturnType<typeof bootSubmissionApp>>;

  const assignA = REQUEST.assignmentId;
  const student = { userId: newId(), role: Role.USER };
  const other = { userId: newId(), role: Role.USER };
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };

  const START = Date.parse('2026-12-11T08:00:00Z');
  const submission = (fields: object = {}, minute = 0) => ({
    _id: newId(),
    assignmentId: assignA,
    mode: 'self_check',
    source: 'student',
    studentRef: REQUEST.studentRef,
    uploadedBy: student.userId,
    files: REQUEST.files,
    snapshot: {
      mode: 'self_check',
      compileCommand: REQUEST.compileCommand,
      submitFiles: REQUEST.submitFiles,
      rules: REQUEST.rules,
      starter: null,
      testGroups: [],
    },
    dedupeKey: null,
    status: 'done',
    stage: 'done',
    checkResult: null,
    error: null,
    jobId: newId(),
    createdAt: new Date(START + minute * 60_000),
    ...fields,
  });
  const done = submission({
    _id: LIST[1].id,
    checkResult: SUCCEEDED.result,
  });
  const failed = submission(
    {
      _id: LIST[0].id,
      status: 'failed',
      stage: 'rules',
      error: FAILED.error,
    },
    1,
  );

  const boot = async (submissions: object[], fields: object = {}) => {
    ctx = await bootSubmissionApp({
      assignments: [
        assignmentSeed({
          _id: assignA,
          courseId: newId(),
          lecturerIds: [lecturer.userId],
          ...fields,
        }),
      ],
      submissions,
    });
  };
  const list = (
    who: { userId: string; role: Role } = student,
    query = 'mode=self_check',
  ) =>
    request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/submissions?${query}`)
      .set('Cookie', authCookie(who));
  const idsOf = async (
    who: { userId: string; role: Role },
    query?: string,
  ): Promise<string[]> =>
    (await list(who, query).expect(200)).body.map((item: any) => item.id);

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(async () => {
    await ctx.close();
    jest.restoreAllMocks();
  });

  it('matches browser-contract/submission-list.json', async () => {
    await boot([done, failed]);
    const res = await list().expect(200);
    expect(res.body).toEqual(LIST);
    expect(ctx.requestsTo('/v1/jobs/query')).toHaveLength(0);
  });

  it('shows students their own submissions and managers all of them', async () => {
    const mine = submission();
    const theirs = submission({ uploadedBy: other.userId }, 1);
    const elsewhere = submission({ assignmentId: newId() }, 2);
    const graded = submission({ mode: 'assessment' }, 3);
    await boot([mine, theirs, elsewhere, graded]);
    expect(await idsOf(student)).toEqual([mine._id]);
    expect(await idsOf(other)).toEqual([theirs._id]);
    for (const who of [lecturer, admin]) {
      expect(await idsOf(who)).toEqual([theirs._id, mine._id]);
    }
  });

  it('narrows to the own submissions with mine=true for every role', async () => {
    const own = submission({ uploadedBy: lecturer.userId });
    // 50 bài mới hơn của sinh viên: lọc sau giới hạn thì bài của giảng viên bị mất.
    const theirs = Array.from({ length: 50 }, (_, i) => submission({}, i + 1));
    await boot([own, ...theirs]);
    const mine = 'mode=self_check&mine=true';
    expect(await idsOf(lecturer, mine)).toEqual([own._id]);
    expect(await idsOf(lecturer)).not.toContain(own._id);
    expect(await idsOf(admin, mine)).toEqual([]);
    expect(await idsOf(student, mine)).toEqual(await idsOf(student));
  });

  it.each(['false', '1', ''])('answers 400 for mine=%s', async (value) => {
    await boot([]);
    await list(student, `mode=self_check&mine=${value}`).expect(400);
  });

  it('returns the 50 newest', async () => {
    const all = Array.from({ length: 51 }, (_, i) => submission({}, i));
    await boot(all);
    expect(await idsOf(student)).toEqual(
      all
        .slice(1)
        .reverse()
        .map((s) => s._id),
    );
  });

  it('asks ai-api once for all waiting submissions', async () => {
    const [first, second] = [0, 1].map((minute) =>
      submission({ status: 'running', stage: 'rules' }, minute),
    );
    await boot([first, second, done]);
    ctx.jobs.set(first.jobId, {
      ...SUCCEEDED,
      jobId: first.jobId,
      submissionId: first._id,
    });
    ctx.jobs.set(second.jobId, {
      ...FAILED,
      jobId: second.jobId,
      submissionId: second._id,
    });
    const res = await list().expect(200);
    const byId = new Map<string, any>(res.body.map((s: any) => [s.id, s]));
    expect(byId.get(first._id)).toMatchObject({
      status: 'done',
      summary: SUCCEEDED.result.summary,
    });
    expect(byId.get(second._id)).toMatchObject({
      status: 'failed',
      errorCode: 'invalid_test_group',
    });
    const queries = ctx.requestsTo('/v1/jobs/query');
    expect(queries).toHaveLength(1);
    expect(queries[0].json.ids.sort()).toEqual(
      [first.jobId, second.jobId].sort(),
    );
  });

  it('stops sending waiting submissions at the first sign that ai-api is down', async () => {
    const waiting = () =>
      submission({ status: 'queued', stage: null, jobId: null });
    await boot([waiting(), waiting(), waiting()]);
    ctx.ai.handler = (req, res) => sendJson(res, 503, {});
    const res = await list().expect(200);
    expect(res.body.map((s: any) => s.status)).toEqual(Array(3).fill('queued'));
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(2);
  });

  it('a closed port stops at the first submission', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await boot(classOf(3));
    await ctx.stopAi();
    const { body } = await readClass();
    expect(body.map((s: any) => s.status)).toEqual(Array(3).fill('queued'));
    // Mỗi lần gửi hỏng để lại một dòng.
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a wrong token stops at the first submission', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await boot(classOf(3));
    ctx.ai.handler = (req, res) => sendJson(res, 401, {});
    await readClass();
    expect(sentIds()).toHaveLength(1);
  });

  // `answers[i]` là mã trả cho bài thứ i; 202 thì trả lời như thường.
  const answerSends = (ids: string[], answers: number[]) => {
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) => {
      const status = answers[ids.indexOf(req.json.submissionId)] ?? 202;
      return req.url !== '/v1/assessments' || status === 202
        ? respond(req, res)
        : sendJson(res, status, {});
    };
  };

  it.each([
    [413, 'failed'],
    [500, 'queued'],
  ])(
    'one refused submission does not hold back the class (%i)',
    async (status, expected) => {
      const all = classOf(3);
      const ids = all.map((s) => s._id);
      await boot(all);
      answerSends(ids, [status]);
      await readClass();
      expect(sentIds()).toEqual(ids);
      const [oldest, ...others] = ctx.submissionModel.docs;
      expect(oldest).toMatchObject({ status: expected, jobId: null });
      for (const doc of others) {
        expect(doc).toMatchObject({
          status: 'queued',
          jobId: expect.any(String),
        });
      }
    },
  );

  it('two 5xx answers in a row stop the read', async () => {
    const all = classOf(5);
    const ids = all.map((s) => s._id);
    await boot(all);
    answerSends(ids, [500, 202, 500, 503]);
    await readClass();
    expect(sentIds()).toEqual(ids.slice(0, 4));
  });

  it('two submissions that always get 5xx do not hold back the class', async () => {
    const all = classOf(6);
    const ids = all.map((s) => s._id);
    await boot(all);
    answerSends(ids, [500, 500]);
    await readClass();
    expect(sentIds()).toEqual(ids.slice(0, 2));
    await readClass();
    // Bài chưa thử đi trước, hai bài hỏng được thử lại sau cùng.
    expect(sentIds().slice(2)).toEqual([...ids.slice(2), ...ids.slice(0, 2)]);
    expect(ctx.submissionModel.docs.map((d: any) => !!d.jobId)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  it('a submission that never gets an answer does not hold back the class', async () => {
    const all = classOf(3);
    const ids = all.map((s) => s._id);
    await boot(all);
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) =>
      req.json.submissionId === ids[0] ? void res.destroy() : respond(req, res);
    await readClass();
    expect(sentIds()).toEqual([ids[0]]);
    await readClass();
    expect(sentIds().slice(1)).toEqual([ids[1], ids[2], ids[0]]);
  });

  it('a submission whose send failed gives its place among the 50 to others', async () => {
    const all = classOf(52, (i) =>
      i < 2 ? { sendFailedAt: new Date(START) } : {},
    );
    await boot(all);
    await readClass();
    expect(sentIds()).toEqual(all.slice(2).map((s) => s._id));
  });

  it('a null job does not break the list', async () => {
    const [waiting] = classOf(1, () => ({ jobId: newId() }));
    await boot([waiting]);
    ctx.ai.handler = (req, res) =>
      sendJson(res, 200, {
        jobs: [
          null,
          { ...ASSESSED, jobId: waiting.jobId, submissionId: waiting._id },
        ],
      });
    const { body } = await readClass();
    expect(body).toMatchObject([{ id: waiting._id, status: 'done' }]);
  });

  it('a 4xx from the job query keeps the stored state', async () => {
    const all = classOf(2, (i) =>
      i === 0 ? { jobId: newId(), status: 'running', stage: 'rules' } : {},
    );
    await boot(all);
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) =>
      req.url === '/v1/jobs/query' ? sendJson(res, 422, {}) : respond(req, res);
    const { body } = await readClass();
    expect(body[1]).toMatchObject({ status: 'running', stage: 'rules' });
    expect(sentIds()).toEqual([all[1]._id]);
  });

  it('sends at most 5 waiting submissions per read', async () => {
    await boot(
      Array.from({ length: 7 }, (_, i) =>
        submission({ status: 'queued', stage: null, jobId: null }, i),
      ),
    );
    const unsent = () =>
      ctx.submissionModel.docs.filter((d: any) => !d.jobId).length;
    await list().expect(200);
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(5);
    expect(unsent()).toBe(2);
  });

  const classOf = (size: number, fields: (i: number) => object = () => ({})) =>
    Array.from({ length: size }, (_, i) =>
      submissionSeed({
        assignmentId: assignA,
        uploadedBy: lecturer.userId,
        source: 'bulk',
        studentRef: `bulk-ref-${i}`,
        jobId: null,
        createdAt: new Date(START + i * 60_000),
        ...fields(i),
      }),
    );
  const readClass = () =>
    list(lecturer, 'mode=assessment&limit=500').expect(200);
  const sentIds = () =>
    ctx.requestsTo('/v1/assessments').map((r) => r.json.submissionId);

  it('sends at most 50 submissions per read, oldest first, until the class is sent', async () => {
    const all = classOf(120);
    // Thứ tự lưu không phải thứ tự nộp.
    await boot([...all].reverse());
    const ids = all.map((s) => s._id);
    expect((await readClass()).body).toHaveLength(120);
    expect(sentIds()).toEqual(ids.slice(0, 50));
    // Không job nào xong: bài đã gửi không được giữ chỗ của bài chưa gửi.
    await readClass();
    expect(sentIds()).toEqual(ids.slice(0, 100));
    await readClass();
    await readClass();
    expect(sentIds()).toEqual(ids);
  });

  it('asks for at most 50 jobs per read, oldest first', async () => {
    const all = classOf(60, () => ({ jobId: newId() }));
    await boot(all);
    for (const { _id, jobId } of all) {
      const waiting = { status: 'queued', stage: null, result: null };
      ctx.jobs.set(jobId, {
        ...ASSESSED,
        ...waiting,
        jobId,
        submissionId: _id,
      });
    }
    const askedIds = () =>
      ctx.requestsTo('/v1/jobs/query').map((r) => [...r.json.ids].sort());
    const jobIds = all.map((s) => s.jobId);
    await readClass();
    expect(askedIds()).toEqual([jobIds.slice(0, 50).sort()]);

    for (const { _id, jobId } of all.slice(0, 50)) {
      ctx.jobs.set(jobId, { ...FAILED, jobId, submissionId: _id });
    }
    await readClass();
    await readClass();
    expect(askedIds()[2]).toEqual(jobIds.slice(50).sort());
  });

  it.each<[string, object]>([
    ['nothing', {}],
    ['no outcomeDefs', { ...ASSESSED.result, outcomeDefs: undefined }],
    ['outcomes: [null]', { ...ASSESSED.result, outcomes: [null] }],
    [
      'an unknown level',
      {
        ...ASSESSED.result,
        outcomes: [{ ...ASSESSED.result.outcomes[0], level: 'program' }],
      },
    ],
    ['criteria: [null]', { ...ASSESSED.result, criteria: [null] }],
    ['outcomeDefs: [null]', { ...ASSESSED.result, outcomeDefs: [null] }],
    ['no suggestions', { ...ASSESSED.result, suggestions: undefined }],
  ])('updates the others when one job result has %s', async (_, result) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const all = classOf(3, () => ({ jobId: newId() }));
    await boot(all);
    all.forEach(({ _id, jobId }, i) =>
      ctx.jobs.set(jobId, {
        ...ASSESSED,
        jobId,
        submissionId: _id,
        ...(i === 0 ? { result } : {}),
      }),
    );
    const { body } = await readClass();
    expect(body.map((s: any) => [s.id, s.status])).toEqual([
      [all[2]._id, 'done'],
      [all[1]._id, 'done'],
      [all[0]._id, 'failed'],
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(`submissionId=${all[0]._id}`);
    expect(ctx.assessmentModel.docs).toHaveLength(2);
  });

  it('shows finished results while ai-api takes no new jobs', async () => {
    const finished = submission({ status: 'running', stage: 'rules' });
    const unsent = submission(
      { status: 'queued', stage: null, jobId: null },
      1,
    );
    await boot([finished, unsent]);
    ctx.jobs.set(finished.jobId, {
      ...SUCCEEDED,
      jobId: finished.jobId,
      submissionId: finished._id,
    });
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) =>
      req.url === '/v1/assessments'
        ? sendJson(res, 503, {})
        : respond(req, res);
    const res = await list().expect(200);
    expect(res.body.map((s: any) => [s.id, s.status])).toEqual([
      [unsent._id, 'queued'],
      [finished._id, 'done'],
    ]);
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(1);
  });

  it('sends nothing after the job query found ai-api down', async () => {
    await boot([
      submission({ status: 'running', stage: 'rules' }),
      submission({ status: 'queued', stage: null, jobId: null }, 1),
    ]);
    ctx.ai.handler = (req, res) => sendJson(res, 503, {});
    await list().expect(200);
    expect(ctx.requestsTo('/v1/jobs/query')).toHaveLength(1);
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(0);
  });

  it('shows the stored state when ai-api is down', async () => {
    await boot([submission({ status: 'running', stage: 'rules' })]);
    await ctx.stopAi();
    const res = await list().expect(200);
    expect(res.body[0].status).toBe('running');
  });

  it.each(['mode=x', 'mode=grading', '', 'mode=self_check&mode=self_check'])(
    'answers 400 invalid_mode for ?%s',
    async (query) => {
      await boot([]);
      const res = await list(student, query).expect(400);
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'invalid_mode',
        message: expect.any(String),
      });
    },
  );

  it('answers 404 for a draft assignment to a student and 401 without a cookie', async () => {
    await boot([], { status: 'draft' });
    await list().expect(404);
    await list(lecturer).expect(200);
    await request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/submissions?mode=self_check`)
      .expect(401);
  });
});
