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
import { fakeModel } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { AssessmentService } from './assessment.service';

const { result: RESULT } = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);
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
