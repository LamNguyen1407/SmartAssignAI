import { Logger } from '@nestjs/common';
import mongoose, { Connection, Model } from 'mongoose';
import {
  Assessment,
  AssessmentSchema,
} from 'src/model/schemas/assessment.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import {
  bootAssessmentApp,
  submissionSeed,
} from '../../../test/helpers/assessment-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { AssessmentService } from './assessment.service';

const SUCCEEDED = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);
const { result: RESULT } = SUCCEEDED;
const VIEW = readContractJson('browser-contract/assessment-view-draft.json');

// Index unique của `submissionId` và khoá lạc quan `revision` chỉ thử được trên Mongo thật (D41).
describeMongo('Assessments on MongoDB', (uri) => {
  let connection: Connection;
  let submissions: Model<Submission>;
  let assessments: Model<Assessment>;
  let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;
  let submission: Submission;

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(uri, { dbName: randomDbName() })
      .asPromise();
    submissions = connection.model<Submission>(
      Submission.name,
      SubmissionSchema as any,
    );
    assessments = connection.model<Assessment>(
      Assessment.name,
      AssessmentSchema as any,
    );
    await Promise.all([submissions.init(), assessments.init()]);
  }, 30000);

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    ctx = await bootAssessmentApp(
      {},
      {
        models: {
          submission: submissions,
          assessment: assessments,
          quota: fakeModel(),
        },
      },
    );
    await submissions.deleteMany({});
    submission = await submissions.create(
      submissionSeed({ uploadedBy: ctx.student.userId }) as any,
    );
  });
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
    jest.restoreAllMocks();
  });

  const submissionId = () => String(submission._id);
  const ensure = () =>
    ctx.app.get(AssessmentService).ensureFromJob(submission, RESULT);
  const stored = () => assessments.findOne({ submissionId: submissionId() });
  const url = async () => `/assessments/${(await stored())._id}`;

  it('creates one assessment when two reads see the finished job at once', async () => {
    for (let round = 0; round < 10; round++) {
      submission = await submissions.create(
        submissionSeed({ uploadedBy: ctx.student.userId }) as any,
      );
      await Promise.all([ensure(), ensure()]);
      expect(
        await assessments.countDocuments({ submissionId: submissionId() }),
      ).toBe(1);
    }
  });

  it('answers both of two parallel reads of a finished job', async () => {
    await ctx.reportJob(submissionId());
    const read = () => ctx.get(`/submissions/${submissionId()}`, ctx.lecturer);
    const answers = await Promise.all([read(), read()]);
    for (const { status, body } of answers) {
      expect(status).toBe(200);
      expect(body).toMatchObject({ status: 'done', assessmentStatus: 'draft' });
    }
    expect(answers[0].body.assessmentId).toBe(answers[1].body.assessmentId);
  });

  it.each([
    ['is absent from the answer', 'job_missing', () => []],
    [
      'belongs to another submission',
      'job_of_other_submission',
      (job: object) => [{ ...job, submissionId: newId() }],
    ],
    [
      'succeeded without a result',
      'result_missing',
      (job: object) => [{ ...job, result: null }],
    ],
  ])(
    'fails a submission once when its job %s, and the student sees no change',
    async (_, reason, answer) => {
      await submissions.deleteMany({});
      const { id } = (await ctx.submit('int a;').expect(201)).body;
      const received = (await ctx.get(`/submissions/${id}`, ctx.student)).body;
      const { jobId } = await submissions.findById(id);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockClear();

      // Giữ mọi câu trả lời tới khi đủ 6 lượt đọc cùng thấy bài còn chờ.
      const waiting: (() => void)[] = [];
      ctx.ai.handler = (req, res) => {
        waiting.push(() =>
          sendJson(res, 200, {
            jobs: answer({ ...SUCCEEDED, jobId, submissionId: id }),
          }),
        );
        if (waiting.length === 6) waiting.forEach((send) => send());
      };
      const reads = await Promise.all(
        [ctx.student, ctx.lecturer]
          .flatMap((who) => [who, who, who])
          .map((who) => ctx.get(`/submissions/${id}`, who)),
      );
      expect(reads.slice(0, 3).map(({ body }) => body)).toEqual(
        Array(3).fill(received),
      );
      for (const { body } of reads.slice(3)) {
        expect(body).toMatchObject({
          status: 'failed',
          error: { code: 'internal_error', message: expect.any(String) },
          assessmentId: null,
        });
      }
      expect(await submissions.findById(id)).toMatchObject({
        status: 'failed',
        error: { code: 'internal_error' },
        dedupeKey: null,
        checkResult: null,
      });
      expect(warn.mock.calls.map(([line]) => line)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^assessment_lost reason=${reason} requestId=\\S+ submissionId=${id} jobId=${jobId}$`,
          ),
        ),
      ]);

      const [listed] = (await ctx.list(ctx.lecturer).expect(200)).body.filter(
        (item: any) => item.id === id,
      );
      expect(listed).toMatchObject({
        status: 'failed',
        errorCode: 'internal_error',
        isLatest: true,
      });
      expect((await ctx.list(ctx.student).expect(200)).body).toMatchObject([
        { id, status: 'queued', errorCode: null, isLatest: true },
      ]);
    },
  );

  // Ghi bản đánh giá xong thì hỏng trước khi ghi `done`, rồi ai-api mất job.
  it('a job lost after its assessment exists keeps the submission done', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockClear();
    const dedupeKey = 'd'.repeat(64);
    await submissions.updateOne({ _id: submission._id }, { dedupeKey });
    await ensure();
    const { body } = await ctx
      .get(`/submissions/${submissionId()}`, ctx.lecturer)
      .expect(200);
    expect(body).toMatchObject({
      status: 'done',
      stage: 'done',
      error: null,
      assessmentStatus: 'draft',
    });
    expect((await submissions.findById(submissionId())).dedupeKey).toBe(
      dedupeKey,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  // Mongoose ép `"0.6"` thành số và ném lỗi với `"abc"`, nên chỉ thấy được trên model thật.
  it.each([
    ['missing', undefined],
    ['null', null],
    ['a text', 'abc'],
    ['a number in a text', '0.6'],
  ])(
    'fails once a submission whose result has an outcomeThreshold that is %s and updates the others',
    async (_, outcomeThreshold) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockClear();
      const valid = await submissions.create(
        submissionSeed({ uploadedBy: ctx.student.userId }) as any,
      );
      await ctx.reportJob(String(valid._id));
      await ctx.reportJob(submissionId(), {
        result: { ...RESULT, outcomeThreshold },
      });
      for (let read = 0; read < 2; read++) {
        const { body } = await ctx.list(ctx.lecturer).expect(200);
        expect(
          Object.fromEntries(body.map((item: any) => [item.id, item.status])),
        ).toEqual({ [String(valid._id)]: 'done', [submissionId()]: 'failed' });
      }
      expect(await stored()).toBeNull();
      const failed = await submissions.findById(submissionId());
      expect(failed).toMatchObject({
        error: { code: 'internal_error' },
        dedupeKey: null,
        checkResult: null,
      });
      expect(warn.mock.calls.map(([line]) => line)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^assessment_lost reason=result_invalid requestId=\\S+ submissionId=${submissionId()} jobId=${failed.jobId}$`,
          ),
        ),
      ]);
      const seen = (
        await ctx.get(`/submissions/${submissionId()}`, ctx.student)
      ).body;
      expect(seen).toMatchObject({ status: 'queued', error: null });
    },
  );

  it('keeps the edits of the lecturer when the job is applied again', async () => {
    await ensure();
    await assessments.updateOne(
      { submissionId: submissionId() },
      { $set: { status: 'reviewed', 'criteria.0.lecturerComment': 'Đã sửa' } },
    );
    await ensure();
    const doc = await stored();
    expect(doc.status).toBe('reviewed');
    expect(doc.criteria[0].lecturerComment).toBe('Đã sửa');
  });

  it('gives the contract view from the stored record', async () => {
    await ensure();
    const { body } = await ctx.get(await url(), ctx.lecturer).expect(200);
    expect({
      ...body,
      id: VIEW.id,
      submissionId: VIEW.submissionId,
      assignmentId: VIEW.assignmentId,
      createdAt: VIEW.createdAt,
    }).toEqual(VIEW);
  });

  it('accepts one of two parallel edits and keeps it', async () => {
    await ensure();
    const target = await url();
    for (let revision = 0; revision < 10; revision++) {
      const edit = (lecturerScore: number) =>
        ctx.patch(
          target,
          { revision, criteria: [{ code: 'T1', lecturerScore }] },
          ctx.lecturer,
        );
      // Điểm khác nhau ở mỗi vòng: gửi lại đúng điểm đang có thì không phải là sửa.
      const step = revision / 100;
      const answers = await Promise.all([edit(0.2 + step), edit(0.9 + step)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(answers.find((r) => r.status === 409).body.code).toBe(
        'assessment_conflict',
      );
      const doc = await stored();
      expect(doc.revision).toBe(revision + 1);
      const winner = answers.find((r) => r.status === 200).body;
      const scoreOf = (criteria: any[]) =>
        criteria.find(({ code }) => code === 'T1').lecturerScore;
      expect(scoreOf(doc.criteria)).toBe(scoreOf(winner.criteria));
    }
  });

  it('reviews and releases once when two requests arrive together, and answers both', async () => {
    await ensure();
    const target = await url();
    for (const [revision, action] of ['review', 'release'].entries()) {
      const call = () =>
        ctx.post(`${target}/${action}`, { revision }, ctx.lecturer).expect(200);
      const [one, other] = await Promise.all([call(), call()]);
      expect(one.body.revision).toBe(revision + 1);
      expect(other.body).toEqual(one.body);
    }
    const doc = await stored();
    expect(doc.status).toBe('released');
    expect(doc.revision).toBe(2);
    expect(doc.releases).toHaveLength(1);
    expect(doc.releases[0]).toMatchObject({ number: 1, withdrawnAt: null });
    expect(String(doc.releases[0].releasedBy)).toBe(ctx.lecturer.userId);
    expect(String(doc.releases[0].reviewedBy)).toBe(ctx.lecturer.userId);
    expect(doc.releases[0].criteria).toEqual(doc.criteria);
  });

  it('keeps a reviewed record for an edit that changes nothing', async () => {
    await ensure();
    const target = await url();
    const { body } = await ctx
      .post(`${target}/review`, { revision: 0 }, ctx.lecturer)
      .expect(200);
    for (const edit of [
      {},
      { criteria: [{ code: 'T1', lecturerScore: null }] },
    ]) {
      const res = await ctx
        .patch(target, { revision: 1, ...edit }, ctx.lecturer)
        .expect(200);
      expect(res.body).toEqual(body);
    }
  });

  it('keeps who reviewed each release after later edits', async () => {
    await ensure();
    const target = await url();
    const act = (action: string, revision: number, who = ctx.lecturer) =>
      ctx.post(`${target}/${action}`, { revision }, who).expect(200);
    await act('review', 0, ctx.admin);
    await act('release', 1);
    await act('withdraw', 2);
    await ctx
      .patch(
        target,
        { revision: 3, criteria: [{ code: 'T1', lecturerScore: 0.5 }] },
        ctx.lecturer,
      )
      .expect(200);
    const doc = await stored();
    expect(doc.reviewedBy).toBeNull();
    expect(String(doc.lastEditedBy)).toBe(ctx.lecturer.userId);
    expect(doc.lastEditedAt).toBeInstanceOf(Date);
    expect(String(doc.releases[0].reviewedBy)).toBe(ctx.admin.userId);
  });

  it('stores the withdrawal inside the last release only', async () => {
    await ensure();
    const target = await url();
    const act = (action: string, revision: number) =>
      ctx.post(`${target}/${action}`, { revision }, ctx.lecturer).expect(200);
    await act('review', 0);
    await act('release', 1);
    await act('withdraw', 2);
    await act('release', 3);
    const { body } = await act('withdraw', 4);
    expect(body.status).toBe('reviewed');

    const { releases } = await stored();
    expect(releases.map(({ number }) => number)).toEqual([1, 2]);
    for (const release of releases) {
      expect(release.withdrawnAt).toBeInstanceOf(Date);
      expect(String(release.withdrawnBy)).toBe(ctx.lecturer.userId);
      expect(release.criteria).toHaveLength(3);
    }
    expect(releases[0].withdrawnAt.getTime()).toBeLessThan(
      releases[1].releasedAt.getTime() + 1,
    );
  });

  it('lists with the filters of the lecturer', async () => {
    await ctx.reportJob(submissionId());
    const newer = await submissions.create(
      submissionSeed({
        uploadedBy: ctx.student.userId,
        status: 'done',
        createdAt: new Date('2026-12-24T09:00:00Z'),
      }) as any,
    );
    const { body } = await ctx.list(ctx.lecturer, '&limit=500').expect(200);
    expect(
      body.map((item: any) => [
        item.id,
        item.isLatest,
        item.summary?.testsPassed,
        item.outcomeSummary?.length,
      ]),
    ).toEqual([
      [String(newer._id), true, undefined, undefined],
      [submissionId(), false, 7, 3],
    ]);
    const latest = await ctx
      .list(ctx.lecturer, '&latestOnly=true&source=student')
      .expect(200);
    expect(latest.body.map((item: any) => item.id)).toEqual([
      String(newer._id),
    ]);
    expect((await ctx.list(ctx.student).expect(200)).body).toHaveLength(2);
  });
});
