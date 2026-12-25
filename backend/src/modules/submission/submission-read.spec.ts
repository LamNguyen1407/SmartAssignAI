import { Logger } from '@nestjs/common';
import * as request from 'supertest';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import { assignmentSeed } from '../../../test/helpers/check-config-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import { bootSubmissionApp } from '../../../test/helpers/submission-app';

const VIEW = readContractJson('browser-contract/submission-view-done.json');
const SUCCEEDED = readContractJson('ai-contract/job-assessment-succeeded.json');
const FAILED = readContractJson('ai-contract/job-assessment-failed.json');
const REQUEST = readContractJson('ai-contract/assessment-request.json');

describe('GET /submissions/:id', () => {
  let ctx: Awaited<ReturnType<typeof bootSubmissionApp>>;
  let warn: jest.SpyInstance;

  const owner = { userId: newId(), role: Role.USER };
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const otherLecturer = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };

  const submission = (fields: object = {}) => ({
    _id: VIEW.id,
    assignmentId: VIEW.assignmentId,
    mode: 'self_check',
    source: 'student',
    studentRef: REQUEST.studentRef,
    uploadedBy: owner.userId,
    files: REQUEST.files,
    snapshot: {
      mode: 'self_check',
      compileCommand: REQUEST.compileCommand,
      submitFiles: REQUEST.submitFiles,
      rules: REQUEST.rules,
      starter: REQUEST.starter,
      testGroups: REQUEST.testGroups,
    },
    dedupeKey: 'd'.repeat(64),
    status: 'running',
    stage: 'rules',
    checkResult: null,
    error: null,
    jobId: SUCCEEDED.jobId,
    createdAt: new Date(VIEW.createdAt),
    updatedAt: new Date(VIEW.updatedAt),
    ...fields,
  });
  const boot = async (fields: object = {}, quotas: object[] = []) => {
    ctx = await bootSubmissionApp(
      {
        assignments: [
          assignmentSeed({
            _id: VIEW.assignmentId,
            courseId: newId(),
            lecturerIds: [lecturer.userId],
            compileCommand: REQUEST.compileCommand,
            submitFiles: REQUEST.submitFiles,
          }),
        ],
        submissions: [submission(fields)],
        quotas,
      },
      { clock: () => new Date('2026-12-13T08:00:00Z') },
    );
  };
  const read = (who: { userId: string; role: Role } = owner, id = VIEW.id) =>
    request(ctx.app.getHttpServer())
      .get(`/submissions/${id}`)
      .set('Cookie', authCookie(who));
  const stored = () => ctx.submissionModel.docs[0];

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(async () => {
    await ctx.close();
    jest.restoreAllMocks();
  });

  it('matches browser-contract/submission-view-done.json', async () => {
    await boot();
    ctx.jobs.set(SUCCEEDED.jobId, SUCCEEDED);
    const res = await read().expect(200);
    expect(res.body).toEqual(VIEW);
    // Bài xong vẫn giữ khoá: nộp lại cùng nội dung không chạy lại.
    expect(stored().dedupeKey).toBe('d'.repeat(64));
  });

  it('shows the stage of a running job', async () => {
    await boot({ status: 'queued', stage: null });
    ctx.jobs.set(SUCCEEDED.jobId, {
      ...SUCCEEDED,
      status: 'running',
      stage: 'compile',
      result: null,
    });
    const res = await read().expect(200);
    expect(res.body).toMatchObject({
      status: 'running',
      stage: 'compile',
      checkResult: null,
    });
    ctx.submissionModel.updateOne.mockClear();
    await read().expect(200);
    expect(ctx.submissionModel.updateOne).not.toHaveBeenCalled();
  });

  it('shows the error of a failed job and frees the content', async () => {
    await boot({ _id: FAILED.submissionId, jobId: FAILED.jobId });
    ctx.jobs.set(FAILED.jobId, FAILED);
    const res = await read(owner, FAILED.submissionId).expect(200);
    expect(res.body).toMatchObject({
      status: 'failed',
      stage: 'rules',
      error: FAILED.error,
      checkResult: null,
    });
    expect(stored().dedupeKey).toBeNull();
  });

  it.each([
    ['is an error page', '<html></html>'],
    ['has no jobs array', { message: 'x' }],
  ])('keeps waiting when the job answer %s', async (_, body) => {
    await boot();
    ctx.ai.handler = (req, res) => sendJson(res, 200, body);
    expect((await read().expect(200)).body.status).toBe('running');
    expect(stored().dedupeKey).toBe('d'.repeat(64));
  });

  it.each([400, 422, 503])(
    'keeps waiting when the job query answers %s',
    async (status) => {
      await boot();
      ctx.ai.handler = (req, res) => sendJson(res, status, {});
      expect((await read().expect(200)).body.status).toBe('running');
      expect(stored().dedupeKey).toBe('d'.repeat(64));
    },
  );

  it('keeps waiting on an unknown job status and logs it once', async () => {
    await boot();
    ctx.jobs.set(SUCCEEDED.jobId, {
      ...SUCCEEDED,
      status: 'paused',
      error: { code: 'x', message: 'server text' },
    });
    expect((await read().expect(200)).body.status).toBe('running');
    expect(stored().dedupeKey).toBe('d'.repeat(64));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(`submissionId=${VIEW.id}`);
    expect(warn.mock.calls[0][0]).toContain('paused');
    expect(warn.mock.calls[0][0]).not.toContain('server text');
  });

  it('does not call ai-api for a finished submission', async () => {
    await boot({ status: 'done', stage: 'done' });
    await read().expect(200);
    expect(ctx.requestsTo('/v1/jobs/query')).toHaveLength(0);
  });

  it('is readable by its owner and the managers of the assignment only', async () => {
    await boot({ status: 'done' });
    for (const who of [owner, lecturer, admin]) await read(who).expect(200);
    for (const who of [otherLecturer, { userId: newId(), role: Role.USER }]) {
      await read(who).expect(404);
    }
    await read(owner, 'x').expect(404);
    await read(owner, newId()).expect(404);
    await request(ctx.app.getHttpServer())
      .get(`/submissions/${VIEW.id}`)
      .expect(401);
  });

  it('stays readable by its owner after the assignment is archived', async () => {
    await boot({ status: 'done' });
    ctx.assignmentModel.docs[0].status = 'archived';
    await read().expect(200);
  });

  it('sends a waiting submission again with the configuration of its snapshot', async () => {
    await boot({ status: 'queued', stage: null, jobId: null });
    ctx.assignmentModel.docs[0].compileCommand = 'g++ -o other charging.cpp';
    expect((await read().expect(200)).body.status).toBe('queued');
    expect(ctx.requestsTo('/v1/assessments').map((r) => r.json)).toEqual([
      REQUEST,
    ]);
    expect(stored().jobId).toEqual(expect.any(String));
  });

  it('gives back one run of the day of submission when the second send is refused', async () => {
    const day = (value: string) => ({
      userId: owner.userId,
      day: value,
      count: 3,
    });
    // Nộp 2026-12-11 08:00 UTC, đọc 2026-12-13.
    await boot({ status: 'queued', stage: null, jobId: null }, [
      day('2026-12-11'),
      day('2026-12-13'),
    ]);
    ctx.ai.handler = (req, res) =>
      sendJson(res, 422, { code: 'invalid_request', message: 'x' });
    const together = await Promise.all([read(), read()]);
    expect(together.map((res) => res.status)).toEqual([200, 200]);
    const last = await read().expect(200);
    expect(last.body).toMatchObject({
      status: 'failed',
      error: { code: 'internal_error' },
    });
    expect(stored().dedupeKey).toBeNull();
    expect(ctx.quotaModel.docs.map((d: any) => d.count)).toEqual([2, 3]);
  });

  it('a late job id does not touch a failed submission', async () => {
    await boot({ status: 'queued', stage: null, jobId: null });
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) => {
      stored().status = 'failed';
      return respond(req, res);
    };
    expect((await read().expect(200)).body.status).toBe('failed');
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(1);
    expect(stored().jobId).toBeNull();
  });

  it('does not hide a database error behind the ai-api handling', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await boot({ status: 'queued', stage: null, jobId: null });
    ctx.submissionModel.updateOne.mockImplementationOnce(() => ({
      exec: () => Promise.reject(new Error('mongo down')),
    }));
    await read().expect(500);
  });

  it.each([
    ['with a job', {}],
    ['without a job', { status: 'queued', stage: null, jobId: null }],
  ])('shows the stored state %s when ai-api is down', async (_, fields) => {
    await boot(fields);
    await ctx.stopAi();
    const res = await read().expect(200);
    expect(res.body.status).toBe(stored().status);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('requestId=');
  });
});
