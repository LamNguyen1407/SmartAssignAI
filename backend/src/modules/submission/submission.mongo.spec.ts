import { Logger } from '@nestjs/common';
import mongoose, { Connection, Model } from 'mongoose';
import * as request from 'supertest';
import {
  SelfCheckQuota,
  SelfCheckQuotaDocument,
  SelfCheckQuotaSchema,
} from 'src/model/schemas/selfCheckQuota.schema';
import {
  Submission,
  SubmissionSchema,
} from 'src/model/schemas/submission.schema';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import { assignmentSeed } from '../../../test/helpers/check-config-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { bootSubmissionApp } from '../../../test/helpers/submission-app';

const SUCCEEDED = readContractJson('ai-contract/job-assessment-succeeded.json');

describeMongo('Submissions on MongoDB', (uri) => {
  let connection: Connection;
  let submissions: Model<Submission>;
  let quotas: Model<SelfCheckQuotaDocument>;
  let ctx: Awaited<ReturnType<typeof bootSubmissionApp>>;

  const assignA = newId();

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(uri, { dbName: randomDbName() })
      .asPromise();
    submissions = connection.model<Submission>(
      Submission.name,
      SubmissionSchema as any,
    );
    quotas = connection.model<SelfCheckQuotaDocument>(
      SelfCheckQuota.name,
      SelfCheckQuotaSchema as any,
    );
    await Promise.all([submissions.init(), quotas.init()]);
  }, 30000);

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  const boot = async (dailyQuota: number) => {
    ctx = await bootSubmissionApp(
      {
        assignments: [
          assignmentSeed({
            _id: assignA,
            courseId: newId(),
            compileCommand: 'g++ -o a a.cpp',
            submitFiles: ['a.cpp'],
          }),
        ],
      },
      { dailyQuota, models: { submission: submissions, quota: quotas } },
    );
  };
  const submit = async (userId: string, content: string) =>
    request(ctx.app.getHttpServer())
      .post(`/assignments/${assignA}/submissions`)
      .set('Cookie', authCookie({ userId, role: Role.USER }))
      .field('mode', 'self_check')
      .attach('files', Buffer.from(content), 'a.cpp');
  const countOf = async (userId: string) =>
    (await quotas.findOne({ userId }).exec()).count;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
    jest.restoreAllMocks();
  });

  it('keeps one submission, one run and one file for 5 identical requests at once', async () => {
    await boot(10);
    const userId = newId();
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => submit(userId, 'int main() {}')),
    );
    expect(answers.map((r) => r.status).sort()).toEqual([
      200, 200, 200, 200, 201,
    ]);
    expect(answers.filter((r) => r.body.reused)).toHaveLength(4);
    expect(new Set(answers.map((r) => r.body.id)).size).toBe(1);

    const docs = await submissions.find({ uploadedBy: userId }).exec();
    expect(docs).toHaveLength(1);
    expect([...ctx.storage.files.keys()]).toEqual([docs[0].files[0].storageId]);
    expect(ctx.requestsTo('/v1/assessments')).toHaveLength(1);
    expect(await countOf(userId)).toBe(1);
  });

  it('lets one of 3 different requests at once use the last run', async () => {
    await boot(1);
    const userId = newId();
    const answers = await Promise.all(
      ['1', '2', '3'].map((n) => submit(userId, `int x = ${n};`)),
    );
    expect(answers.map((r) => r.status).sort()).toEqual([201, 429, 429]);
    expect(await countOf(userId)).toBe(1);
    expect(ctx.storage.files.size).toBe(1);
  });

  it('allows many submissions without a dedupe key and reads the snapshot back', async () => {
    await boot(10);
    const userId = newId();
    await submit(userId, 'int y;');
    await submissions.updateOne({ uploadedBy: userId }, { dedupeKey: null });
    await submit(userId, 'int y;');
    await submissions.updateMany({ uploadedBy: userId }, { dedupeKey: null });
    const docs = await submissions.find({ uploadedBy: userId }).exec();
    expect(docs.map((d) => d.dedupeKey)).toEqual([null, null]);
    expect(docs[0].snapshot).toEqual({
      mode: 'self_check',
      compileCommand: 'g++ -o a a.cpp',
      submitFiles: ['a.cpp'],
      rules: { allowedIncludes: [], bannedPatterns: [] },
      starter: null,
      testGroups: [],
    });
  });

  it('finds an earlier submission through an index', async () => {
    await boot(10);
    const findOne = jest.spyOn(submissions, 'findOne');
    await submit(newId(), 'int z;');
    const plan = JSON.stringify(
      await submissions.find(findOne.mock.calls[0][0]).explain('queryPlanner'),
    );
    expect(plan).toContain('IXSCAN');
    expect(plan).not.toContain('COLLSCAN');
  });

  it('sorts the own list of self checks through an index', async () => {
    await boot(10);
    const userId = newId();
    await submit(userId, 'int sorted;');
    const [doc] = await submissions.find({ uploadedBy: userId }).lean().exec();
    await submissions.insertMany(
      Array.from({ length: 20 }, () => ({
        ...doc,
        _id: newId(),
        assignmentId: newId(),
        dedupeKey: null,
      })) as any[],
    );
    const find = jest.spyOn(submissions, 'find');
    await request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/submissions?mode=self_check`)
      .set('Cookie', authCookie({ userId, role: Role.USER }))
      .expect(200);
    const query = find.mock.results[0].value.clone();
    const { queryPlanner } = await query.explain('queryPlanner');
    const plan = JSON.stringify(queryPlanner.winningPlan);
    expect(plan).toContain('"stage":"IXSCAN","keyPattern":{"assignmentId":1');
    expect(plan).not.toContain('"SORT"');
  });

  it('keeps a finished submission when an older running answer arrives late', async () => {
    await boot(10);
    const userId = newId();
    const { id } = (await submit(userId, 'int late;')).body;
    const { jobId } = await submissions.findById(id).exec();
    ctx.ai.handler = async (req, res) => {
      // Lượt đọc khác ghi kết quả trong lúc lượt này còn chờ ai-api.
      await submissions.updateOne(
        { _id: id },
        { $set: { status: 'done', stage: 'done' } },
      );
      sendJson(res, 200, {
        jobs: [
          {
            ...SUCCEEDED,
            jobId,
            submissionId: id,
            status: 'running',
            stage: 'compile',
            result: null,
          },
        ],
      });
    };
    const res = await request(ctx.app.getHttpServer())
      .get(`/submissions/${id}`)
      .set('Cookie', authCookie({ userId, role: Role.USER }))
      .expect(200);
    expect(ctx.requestsTo('/v1/jobs/query')).toHaveLength(1);
    expect(res.body).toMatchObject({ status: 'done', stage: 'done' });
  });

  it.each([
    ['is absent from the answer', () => []],
    [
      'belongs to another submission',
      (job: object) => [{ ...job, submissionId: newId() }],
    ],
    ['succeeded without a result', (job: object) => [{ ...job, result: null }]],
  ])(
    'fails a submission once and gives its run back when its job %s',
    async (_, answer) => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      await boot(10);
      const userId = newId();
      await submit(userId, 'int other;');
      const { id } = (await submit(userId, 'int lost;')).body;
      const { jobId } = await submissions.findById(id).exec();
      expect(await countOf(userId)).toBe(2);

      const respond = ctx.ai.handler;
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
        Array.from({ length: 6 }, () =>
          request(ctx.app.getHttpServer())
            .get(`/submissions/${id}`)
            .set('Cookie', authCookie({ userId, role: Role.USER })),
        ),
      );
      for (const res of reads) {
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
          status: 'failed',
          checkResult: null,
          error: { code: 'internal_error', message: expect.any(String) },
        });
        expect(res.body.error.message).not.toBe('');
      }
      expect((await submissions.findById(id).exec()).dedupeKey).toBeNull();
      expect(await countOf(userId)).toBe(1);

      ctx.ai.handler = respond;
      const again = await submit(userId, 'int lost;');
      expect(again.status).toBe(201);
      expect(again.body).toMatchObject({ reused: false, status: 'queued' });
      expect(again.body.id).not.toBe(id);
      expect(await countOf(userId)).toBe(2);
    },
  );

  it('lists the summary without loading the details of the result', async () => {
    await boot(10);
    const userId = newId();
    const { id } = (await submit(userId, 'int list;')).body;
    await submissions.updateOne(
      { _id: id },
      { $set: { status: 'done', checkResult: SUCCEEDED.result } },
    );
    const find = jest.spyOn(submissions, 'find');
    const res = await request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/submissions?mode=self_check`)
      .set('Cookie', authCookie({ userId, role: Role.USER }))
      .expect(200);
    expect(res.body).toMatchObject([{ id, summary: SUCCEEDED.result.summary }]);
    const [loaded] = await find.mock.results[0].value.clone().exec();
    expect(loaded.checkResult.tests).toBeUndefined();
    expect(loaded.checkResult.compile).toBeUndefined();
    expect(loaded.checkResult.rules).toBeUndefined();
  });

  // Hai lượt đọc cùng lúc chỉ tranh chấp được trên Mongo thật: model giả đưa chung một bản ghi.
  it('sends a submission whose last send failed after the others', async () => {
    await boot(10);
    const userId = newId();
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      ids.push((await submit(userId, `int f = ${n};`)).body.id);
    }
    await submissions.updateMany({ _id: { $in: ids } }, { jobId: null });
    await submissions.updateOne({ _id: ids[0] }, { sendFailedAt: new Date() });
    const before = ctx.requestsTo('/v1/assessments').length;
    await request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/submissions?mode=self_check`)
      .set('Cookie', authCookie({ userId, role: Role.USER }))
      .expect(200);
    const sent = ctx.requestsTo('/v1/assessments').slice(before);
    expect(sent.map((r) => r.json.submissionId)).toEqual([
      ids[1],
      ids[2],
      ids[0],
    ]);
  });

  it('a lost job leaves one warning line', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await boot(10);
    const userId = newId();
    const { id } = (await submit(userId, 'int gone;')).body;
    const { jobId } = await submissions.findById(id).exec();
    const waiting: (() => void)[] = [];
    ctx.ai.handler = (req, res) => {
      waiting.push(() => sendJson(res, 200, { jobs: [] }));
      if (waiting.length === 2) waiting.forEach((send) => send());
    };
    const read = () =>
      request(ctx.app.getHttpServer())
        .get(`/submissions/${id}`)
        .set('Cookie', authCookie({ userId, role: Role.USER }))
        .expect(200);
    await Promise.all([read(), read()]);
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      expect.stringMatching(
        new RegExp(
          `^self_check_lost reason=job_missing requestId=\\S+ submissionId=${id} jobId=${jobId}$`,
        ),
      ),
    ]);
  });

  it('the list does not load snapshots', async () => {
    await boot(10);
    const userId = newId();
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      ids.push((await submit(userId, `int s = ${n};`)).body.id);
    }
    const snapshot = {
      mode: 'self_check',
      compileCommand: 'g++ -o a a.cpp',
      submitFiles: ['a.cpp'],
      rules: { allowedIncludes: [], bannedPatterns: [] },
      starter: null,
      testGroups: [
        {
          id: newId(),
          name: 'Nhóm mẫu',
          visibility: 'public',
          runCommand: './a',
          compare: 'exact',
          timeLimitSec: 1,
          cases: [{ name: 'c1', files: [], stdin: '', expected: '1' }],
        },
      ],
    };
    await submissions.updateMany(
      { _id: { $in: ids.slice(0, 2) } },
      { $set: { status: 'done' } },
    );
    await submissions.updateOne(
      { _id: ids[2] },
      { $set: { jobId: null, snapshot } },
    );
    const sentBefore = ctx.requestsTo('/v1/assessments').length;
    const find = jest.spyOn(submissions, 'find');
    await request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/submissions?mode=self_check`)
      .set('Cookie', authCookie({ userId, role: Role.USER }))
      .expect(200);

    const loaded = (
      await Promise.all(
        find.mock.results.map(({ value }) => value.clone().exec()),
      )
    ).flat();
    const finished = loaded.filter((doc) => doc.status === 'done');
    expect(finished.length).toBeGreaterThanOrEqual(2);
    for (const doc of finished) {
      expect(doc.snapshot).toBeUndefined();
      expect(doc.redactedLines).toBeUndefined();
    }
    const sent = ctx.requestsTo('/v1/assessments').slice(sentBefore);
    expect(sent.map((r) => r.json)).toEqual([
      expect.objectContaining({
        submissionId: ids[2],
        compileCommand: snapshot.compileCommand,
        testGroups: snapshot.testGroups,
      }),
    ]);
  });
});
