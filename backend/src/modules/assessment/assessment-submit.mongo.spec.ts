import { Logger } from '@nestjs/common';
import mongoose, { Connection, Model } from 'mongoose';
import * as request from 'supertest';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import {
  assessmentSeed,
  studentSeed,
} from '../../../test/helpers/assessment-seed';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { bootSubmissionApp } from '../../../test/helpers/submission-app';
import { SubmissionService } from '../submission/submission.service';

const SUCCEEDED = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);

// Index unique của `dedupeKey` là thứ giữ luật "mỗi lúc một bài" khi hai request chạy song song.
describeMongo('Assessment submissions on MongoDB', (uri) => {
  let connection: Connection;
  let submissions: Model<Submission>;
  let ctx: Awaited<ReturnType<typeof bootSubmissionApp>>;
  let seed: ReturnType<typeof assessmentSeed>;
  let student: { userId: string; role: Role };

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

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    seed = assessmentSeed();
    student = { userId: newId(), role: Role.USER };
    ctx = await bootSubmissionApp(
      { ...seed, users: [studentSeed({ _id: student.userId })] },
      { models: { submission: submissions, quota: fakeModel() } },
    );
  });
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
    jest.restoreAllMocks();
  });

  const submit = async (content: string) =>
    request(ctx.app.getHttpServer())
      .post(`/assignments/${seed.assignments[0]._id}/submissions`)
      .set('Cookie', authCookie(student))
      .field('mode', 'assessment')
      .attach('files', Buffer.from(content), 'charging.cpp');
  const read = (id: string) =>
    request(ctx.app.getHttpServer())
      .get(`/submissions/${id}`)
      .set('Cookie', authCookie(student))
      .expect(200);
  const stored = () =>
    submissions.find({ uploadedBy: student.userId }).sort({ _id: 1 }).exec();
  const expectOneOfEach = async () => {
    const docs = await stored();
    expect(docs).toHaveLength(1);
    expect([...ctx.storage.files.keys()]).toEqual([docs[0].files[0].storageId]);
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(1);
  };

  it('keeps one submission for two identical requests at once', async () => {
    const answers = await Promise.all([submit('int a;'), submit('int a;')]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(answers.filter((r) => r.body.reused)).toHaveLength(1);
    expect(answers[0].body.id).toBe(answers[1].body.id);
    await expectOneOfEach();
  });

  it('accepts one of two different requests at once', async () => {
    const answers = await Promise.all([submit('int a;'), submit('int b;')]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(answers.find((r) => r.status === 409).body.code).toBe(
      'assessment_in_progress',
    );
    await expectOneOfEach();
  });

  it('submits again when the parallel winner failed meanwhile', async () => {
    const service = ctx.app.get(SubmissionService);
    const store = service.store.bind(service);
    jest.spyOn(service, 'store').mockImplementationOnce(async (...args) => {
      await store(...args); // request kia thắng
      return store(...args).catch(async (error) => {
        await submissions.updateMany(
          { uploadedBy: student.userId },
          { $set: { status: 'failed', dedupeKey: null } },
        );
        throw error;
      });
    });
    const { status, body } = await submit('int a;');
    expect([status, body.reused]).toEqual([201, false]);
    const docs = await stored();
    expect(docs.map((doc) => doc.status)).toEqual(['failed', 'queued']);
    expect(body.id).toBe(String(docs[1]._id));
  });

  it('sends the stored request again unchanged', async () => {
    const respond = ctx.ai.handler;
    ctx.ai.handler = (req, res) => sendJson(res, 503, {});
    const { id } = (await submit('// MSSV: 1\nint a;')).body;
    ctx.ai.handler = respond;
    await read(id);
    const [first, again] = ctx.requestsTo('/v1/assessments');
    expect(again.json).toEqual(first.json);
    // Hai chỗ dễ mất khi lưu: object rỗng (Mongoose `minimize`) và khoá có dấu chấm.
    expect(again.json.criteria[0].config).toEqual({});
    expect(again.json.redactedLines).toEqual({ 'charging.cpp': [1] });
  });

  it('sends an empty redactedLines when no line is hidden', async () => {
    await submit('int a;');
    const [{ json }] = ctx.requestsTo('/v1/assessments');
    expect(json.redactedLines).toEqual({});
  });

  it('does not show the student that the record changed', async () => {
    const { body } = await submit('int a;');
    expect(body.updatedAt).toBe(body.createdAt);
    const [{ jobId }] = await stored();
    ctx.jobs.set(jobId, {
      ...SUCCEEDED,
      jobId,
      submissionId: body.id,
      status: 'running',
      stage: 'static',
      result: null,
    });
    expect((await read(body.id)).body).toEqual(body);
    const [doc] = (await stored()) as any[];
    expect(doc.stage).toBe('static');
    expect(doc.updatedAt.getTime()).toBeGreaterThan(doc.createdAt.getTime());
  });

  it('finds the latest submission through an index', async () => {
    const find = jest.spyOn(submissions, 'find');
    await submit('int a;');
    const plan = JSON.stringify(
      await submissions
        .find((find.mock.calls as any[][])[0][0])
        .sort({ createdAt: -1, _id: -1 })
        .explain('queryPlanner'),
    );
    expect(plan).toContain('IXSCAN');
    expect(plan).toContain('studentRef');
    expect(plan).not.toContain('COLLSCAN');
  });
});
