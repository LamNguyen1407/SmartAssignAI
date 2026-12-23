import { Logger } from '@nestjs/common';
import mongoose, { Connection, Model } from 'mongoose';
import * as request from 'supertest';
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
  Who,
} from '../../../test/helpers/assessment-app';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';

const URL = '/me/assessment-submissions';

describeMongo('GET /me/assessment-submissions on MongoDB', (uri) => {
  let connection: Connection;
  let submissions: Model<Submission>;
  let assessments: Model<Assessment>;
  let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;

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
    await Promise.all([submissions.deleteMany({}), assessments.deleteMany({})]);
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
  });
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
    jest.restoreAllMocks();
  });

  const mine = async (who: Who = ctx.student): Promise<any[]> =>
    (await ctx.get(URL, who).expect(200)).body;
  const seed = (fields: object) =>
    submissions.create(submissionSeed(fields) as any);
  const submitAndGrade = async () => {
    const { id } = (await ctx.submit('int a;\n').expect(201)).body;
    await ctx.reportJob(id);
    const { body } = await ctx.get(`/submissions/${id}`, ctx.lecturer);
    return { id, url: `/assessments/${body.assessmentId}` };
  };
  const archive = () => {
    ctx.assignmentModel.docs[0].status = 'archived';
  };

  it('leads to a report released after the assignment was archived', async () => {
    const { id, url } = await submitAndGrade();
    archive();
    await ctx.list(ctx.student).expect(404);
    await ctx.post(`${url}/review`, { revision: 0 }, ctx.lecturer).expect(200);
    await ctx.post(`${url}/release`, { revision: 1 }, ctx.lecturer).expect(200);

    expect(await mine()).toEqual([
      expect.objectContaining({
        id,
        assignmentId: ctx.assignmentId,
        assignmentTitle: ctx.assignmentModel.docs[0].title,
        status: 'done',
        assessmentStatus: 'released',
      }),
    ]);
    const { body } = await ctx.get(`/submissions/${id}`, ctx.student);
    expect(body.report.criteria).toHaveLength(3);
  });

  it('gives the item of the assignment list plus the assignment, the same at every step before the release', async () => {
    const { id } = (await ctx.submit('int a;\n').expect(201)).body;
    const [listed] = (await ctx.list(ctx.student).expect(200)).body;
    const received = [
      {
        ...listed,
        assignmentId: ctx.assignmentId,
        assignmentTitle: ctx.assignmentModel.docs[0].title,
      },
    ];
    expect(received[0]).toMatchObject({
      id,
      status: 'queued',
      stage: null,
      summary: null,
      errorCode: null,
      isLatest: true,
      studentLabel: null,
      assessmentId: null,
      assessmentStatus: 'pending',
      outcomeSummary: null,
    });
    expect(await mine()).toEqual(received);
    await ctx.reportJob(id, {
      status: 'running',
      stage: 'tests',
      result: null,
    });
    expect(await mine()).toEqual(received);
    await ctx.reportJob(id);
    expect(await mine()).toEqual(received);
    expect((await submissions.findById(id)).status).toBe('done');

    const failed = await seed({
      uploadedBy: ctx.other.userId,
      status: 'failed',
      stage: 'tests',
      error: { code: 'invalid_test_group', message: 'nhom-bi-mat' },
    });
    const { body, text } = await ctx.get(URL, ctx.other).expect(200);
    expect(body).toEqual([
      {
        ...received[0],
        id: String(failed._id),
        createdAt: body[0].createdAt,
      },
    ]);
    expect(text).not.toMatch(/invalid_test_group|nhom-bi-mat|updatedAt/);
  });

  it('masks the own submission of someone who manages the assignment by now', async () => {
    await seed({ uploadedBy: ctx.lecturer.userId, status: 'failed' });
    expect(await mine(ctx.lecturer)).toMatchObject([
      { status: 'queued', assessmentStatus: 'pending', studentLabel: null },
    ]);
  });

  it('gives only what the caller submitted for assessment', async () => {
    const own = await seed({ uploadedBy: ctx.student.userId, status: 'done' });
    await seed({ uploadedBy: ctx.other.userId, status: 'done' });
    await seed({
      uploadedBy: ctx.student.userId,
      status: 'done',
      mode: 'self_check',
    });
    // Người từng tải bài cả lớp không nhận lại bài nào của lớp (D53).
    for (const who of [ctx.student, ctx.demoted, ctx.lecturer]) {
      await seed({ uploadedBy: who.userId, source: 'bulk', status: 'done' });
    }
    expect((await mine()).map(({ id }) => id)).toEqual([String(own._id)]);
    expect(await mine(ctx.demoted)).toEqual([]);
    expect(await mine(ctx.lecturer)).toEqual([]);
    await request(ctx.app.getHttpServer()).get(URL).expect(401);
  });

  it('gives the 50 newest of all assignments and marks the latest of each', async () => {
    const second = { ...ctx.assignmentModel.docs[0], _id: newId(), title: 'B' };
    ctx.assignmentModel.docs.push(second);
    const docs = [];
    for (let i = 0; i < 51; i++) {
      const ofSecond = i % 2 === 1;
      docs.push(
        await seed({
          uploadedBy: ctx.student.userId,
          status: 'done',
          createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)),
          ...(ofSecond && { assignmentId: second._id, studentRef: 'ref-b' }),
        }),
      );
    }
    const items = await mine();
    expect(items.map(({ id }) => id)).toEqual(
      docs
        .slice(1)
        .reverse()
        .map(({ _id }) => String(_id)),
    );
    expect(items.slice(0, 3)).toMatchObject([
      { isLatest: true, assignmentId: ctx.assignmentId },
      { isLatest: true, assignmentId: second._id, assignmentTitle: 'B' },
      { isLatest: false },
    ]);
  });

  it('reads and sorts through an index', async () => {
    await seed({ uploadedBy: ctx.student.userId, status: 'done' });
    const find = jest.spyOn(submissions, 'find');
    await mine();
    const query = find.mock.results[0].value.clone();
    const plan = JSON.stringify(await query.explain('queryPlanner'));
    expect(plan).toContain('IXSCAN');
    expect(plan).not.toMatch(/COLLSCAN|"SORT"/);
  });
});
