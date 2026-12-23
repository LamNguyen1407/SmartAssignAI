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
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';
import { bootSubmissionApp } from '../../../test/helpers/submission-app';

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
});
