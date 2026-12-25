import { Logger } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import * as fs from 'fs';
import { Connection, Types } from 'mongoose';
import * as os from 'os';
import * as path from 'path';
import * as request from 'supertest';
import { hmacRef } from 'src/common/hmac-ref';
import { Role } from 'src/model/schemas/user.schema';
import {
  assessmentSeed,
  studentSeed,
} from '../../../test/helpers/assessment-seed';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  sendJson,
  sseFrame,
  sseHeaders,
  startFakeAiServer,
} from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo, randomDbName } from '../../../test/helpers/mongo-test';

const SUCCEEDED = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);
const NAME = 'Tên Riêng Của A';
const QUESTION = 'CAUHOIRIENG vì sao hàm này sai';
const CODE = 'BIMATCODE';
const PASSWORD = 'Abcdef1!';
const USER_REF_SECRET = 'S'.repeat(40);
const STUDENT_REF_SECRET = 'R'.repeat(40);

type Who = { userId: string; role: Role };

// Cả AppModule trên MongoDB thật và ai-api giả: dữ liệu chỉ sinh ra qua các route thật.
async function bootApp(uri: string, cleanups: (() => Promise<unknown>)[]) {
  const jobs = new Map<string, any>();
  const gates: Record<string, () => Promise<void>> = {};
  const ai = { loseAnswer: false, down: false };
  const server = await startFakeAiServer(async (req, res) => {
    if (req.url === '/v1/answers/stream') {
      sseHeaders(res);
      res.write(sseFrame('delta', { text: 'x' }));
      await gates.answer?.();
      res.write(
        sseFrame('final', {
          status: 'not_in_spec',
          answer: 'Trả lời',
          citations: [],
          mode: 'fast',
          traceId: null,
          usage: {},
          checks: {},
          suggestedTitle: QUESTION,
        }),
      );
      return void res.end();
    }
    if (req.url === '/v1/jobs/query') {
      const found = req.json.ids.map((id: string) => jobs.get(id));
      await gates.query?.();
      return sendJson(res, 200, { jobs: found.filter(Boolean) });
    }
    if (req.method === 'DELETE') {
      if (ai.down) return sendJson(res, 503, {});
      const submissionId = req.url.split('/').pop();
      for (const [id, job] of jobs) {
        if (job.submissionId === submissionId) jobs.delete(id);
      }
      await gates.erased?.();
      res.writeHead(204);
      return void res.end();
    }
    await gates.assess?.();
    const jobId = newId();
    const { submissionId } = req.json;
    jobs.set(jobId, { ...SUCCEEDED, jobId, submissionId });
    if (ai.loseAnswer) return void res.destroy();
    return sendJson(res, 202, { jobId });
  });
  cleanups.push(() => server.close());

  const url = new URL(uri);
  url.pathname = `/${randomDbName()}`;
  Object.assign(process.env, {
    MONGODB_URI: url.toString(),
    JWT_SECRET: TEST_JWT_SECRET,
    AI_SERVICE_URL: server.url,
    AI_SERVICE_TOKEN: 'T'.repeat(40),
    USER_REF_SECRET,
    STUDENT_REF_SECRET,
  });
  const { AppModule } = await import('../../app.module');
  const { configureApp } = await import('../../app.setup');
  const { EmailService } = await import('../email/email.service');
  const { FileStorage } = await import('../storage/file-storage');
  const sendMail = jest.fn();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailService)
    .useValue({ sendMail })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  cleanups.push(() => app.close());
  configureApp(app);
  await listenLocal(app);
  const connection = moduleRef.get<Connection>(getConnectionToken());
  cleanups.push(() => connection.dropDatabase());
  await Promise.all(Object.values(connection.models).map((m) => m.init()));
  const model = (name: string): any =>
    moduleRef.get(getModelToken(name), { strict: false });

  const person = (role: Role): Who => ({ userId: newId(), role });
  const a = person(Role.USER);
  const lecturer = person(Role.LECTURE);
  const admin = person(Role.ADMIN);
  const password = await bcrypt.hash(PASSWORD, 4);
  await model('User').insertMany(
    [a, lecturer, admin].map(({ userId, role }, i) =>
      studentSeed({
        _id: userId,
        role,
        name: role === Role.USER ? NAME : `Người ${i}`,
        username: `user${i}`,
        email: `user${i}@example.invalid`,
        gender: 'other',
        password,
      }),
    ),
  );
  const spec = newId();
  const seed = assessmentSeed({
    lecturerIds: [lecturer.userId],
    status: 'open',
    currentSpecId: spec,
  });
  const assignmentId = String((seed.assignments[0] as any)._id);
  const file = {
    courseId: seed.courses[0]._id,
    userId: lecturer.userId,
    assignmentId,
    filename: 'a.md',
    mimetype: 'text/markdown',
    size: 1,
    version: 1,
  };
  await model('Course').insertMany(
    seed.courses.map((c) => ({ id: 'CO1', ...c })),
  );
  await model('DocumentFile').insertMany([
    ...seed.documents.map((d) => ({ ...file, ...d })),
    { ...file, _id: spec, kind: 'spec', version: 2 },
  ]);
  await model('TestGroup').insertMany(
    seed.groups.map((g: object) => ({
      createdBy: lecturer.userId,
      uncompressedSize: 1,
      sha256: 'x',
      size: 1,
      filename: 'x.zip',
      ...g,
    })),
  );
  await model('Criterion').insertMany(seed.criteria);
  await model('Assignment').insertMany(
    seed.assignments.map((x: object) => ({
      semester: 'HK1',
      index: 1,
      title: 'Bài A',
      ...x,
    })),
  );

  const http = () => request(app.getHttpServer());
  const as = (test: request.Test, who: Who) =>
    test.set('Cookie', authCookie(who));
  const api = {
    login: () =>
      http()
        .post('/auth/login')
        .send({ identifier: 'user0', password: PASSWORD }),
    refresh: (cookie: string) =>
      http().post('/auth/refresh').set('Cookie', cookie),
    changePassword: () =>
      as(http().post('/auth/change-password'), a).send({
        oldPassword: PASSWORD,
        newPassword: 'Moi-mat-khau1!',
      }),
    resetPassword: (token: string) =>
      http()
        .post('/auth/reset-password')
        .send({ token, password: 'Moi-mat-khau1!' }),
    review: (id: string) => as(http().get(`/assessments/${id}`), lecturer),
    logout: () => as(http().post('/auth/logout'), a),
    forgot: () =>
      http()
        .post('/auth/forgot-password')
        .send({ email: 'user0@example.invalid' }),
    session: () => as(http().post('/chat/sessions'), a).send({ assignmentId }),
    ask: (id: string) =>
      as(http().post(`/chat/sessions/${id}/messages/stream`), a).send({
        question: QUESTION,
      }),
    escalate: (id: string) =>
      as(http().post(`/messages/${id}/escalate`), a).send({}),
    submit: (mode: string, content = `int ${CODE};`) =>
      as(http().post(`/assignments/${assignmentId}/submissions`), a)
        .field('mode', mode)
        .attach('files', Buffer.from(content), 'charging.cpp'),
    list: () =>
      as(
        http().get(`/assignments/${assignmentId}/submissions?mode=assessment`),
        lecturer,
      ),
    escalations: () => as(http().get('/escalations'), lecturer),
    close: (id: string) =>
      as(http().post(`/escalations/${id}/close`), lecturer).send({
        note: 'Ghi chú',
      }),
    erase: () => as(http().delete('/me/data'), a),
    deleteSession: (chatSessionID: string) =>
      as(http().delete('/chat/deleteChatSession'), a).send({ chatSessionID }),
    adminDelete: (id: unknown) =>
      as(http().delete('/user'), admin).send({ id }),
  };
  // Phiên có một câu trả lời của trợ lý.
  const answered = async () => {
    const sessionId = (await api.session().expect(201)).body.data._id;
    await api.ask(sessionId).expect(200);
    const bot = await model('Message').findOne({
      sessionId,
      type: 'assistant',
    });
    return { sessionId, messageId: String(bot._id) };
  };

  return {
    api,
    ai,
    a,
    admin,
    assignmentId,
    gates,
    jobs,
    model,
    connection,
    sendMail,
    answered,
    storage: moduleRef.get(FileStorage, { strict: false }),
    // Mọi dấu vết của A ở mọi collection, kể cả file GridFS. Dấu chờ xoá job được phép ở lại.
    traces: async () => {
      const needles = [
        a.userId,
        NAME,
        QUESTION,
        CODE,
        hmacRef(USER_REF_SECRET, a.userId),
        hmacRef(STUDENT_REF_SECRET, `${assignmentId}:${a.userId}`),
      ];
      const found: string[] = [];
      for (const { name } of await connection.db.listCollections().toArray()) {
        if (name === 'pendingerasures') continue;
        for (const doc of await connection.db
          .collection(name)
          .find()
          .toArray()) {
          const data = name.endsWith('.chunks')
            ? Buffer.from(doc.data.buffer).toString('utf8')
            : JSON.stringify(doc);
          if (needles.some((needle) => data.includes(needle))) found.push(name);
        }
      }
      return found;
    },
    unmarkedJobs: async () => {
      const marks = await model('PendingErasure').find().lean();
      const marked = marks.map((m: any) => String(m.submissionId));
      return [...jobs.values()].filter((j) => !marked.includes(j.submissionId));
    },
  };
}

type Ctx = Awaited<ReturnType<typeof bootApp>>;

describeMongo('erasing an account in the real app (MongoDB)', (uri) => {
  const savedEnv = process.env;
  const savedCwd = process.cwd();
  let tmp: string;
  let ctx: Ctx;
  // Dọn theo thứ tự ngược, kể cả khi app không khởi động được.
  let cleanups: (() => Promise<unknown>)[];

  beforeEach(async () => {
    // Thư mục rỗng để ConfigModule không đọc .env của máy dev.
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'erase-'));
    process.chdir(tmp);
    process.env = { ...savedEnv, NODE_ENV: 'test' };
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
    const own: typeof cleanups = (cleanups = []);
    const booted = await bootApp(uri, own);
    // Jest không dừng được hook quá hạn: app lên trễ mà thay `ctx` thì test sau xoá ở app này, hỏi ở
    // app kia.
    if (cleanups === own) ctx = booted;
    else for (const cleanup of own.reverse()) await cleanup();
  }, 30_000);

  afterEach(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    jest.restoreAllMocks();
    process.chdir(savedCwd);
    process.env = savedEnv;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  // Chỗ dừng: `reached` xong khi request đã tới, `release` cho nó đi tiếp.
  const gate = () => {
    let release: () => void;
    let arrive: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (arrive = resolve));
    const wait = () => {
      arrive();
      return released;
    };
    return { wait, reached, release };
  };

  // Giữ request ngay trước lần gọi kế tiếp của `target[method]`.
  const holdBefore = (target: any, method: string) => {
    const g = gate();
    const original = target[method].bind(target);
    jest.spyOn(target, method).mockImplementationOnce((...args: any[]) => {
      const run = async () => {
        await g.wait();
        const result = original(...args);
        return result?.exec ? result.exec() : result;
      };
      let running: Promise<unknown>;
      const start = () => (running ??= run());
      const held = {
        select: () => held,
        exec: start,
        then: (ok: any, bad: any) => start().then(ok, bad),
        catch: (bad: any) => start().catch(bad),
      };
      return held;
    });
    return g;
  };

  const holdAi = (name: string) => {
    const g = gate();
    ctx.gates[name] = g.wait;
    return g;
  };

  // Request đang bay, xoá xong hẳn rồi request mới đi tiếp.
  const eraseDuring = async (
    g: ReturnType<typeof gate>,
    send: () => request.Test,
  ) => {
    const inFlight = send().then((res) => res);
    await g.reached;
    await ctx.api.erase().expect(200);
    g.release();
    return inFlight;
  };

  const expectAccountGone = (res: request.Response) => {
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      statusCode: 401,
      code: 'account_gone',
      message: expect.any(String),
    });
  };

  // Yêu cầu đặt lại mật khẩu làm nốt phần việc của nó sau khi đã trả lời.
  const eventually = async (check: () => boolean) => {
    for (let i = 0; i < 500 && !check(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(check()).toBe(true);
  };
  const forgotAndMailed = async () => {
    await ctx.api.forgot().expect(201);
    await eventually(() => ctx.sendMail.mock.calls.length === 1);
  };

  const expectNothingLeft = async () => {
    expect(await ctx.traces()).toEqual([]);
    expect(await ctx.unmarkedJobs()).toEqual([]);
  };

  it('erases everything the real routes wrote, both tokens included', async () => {
    await ctx.api.login().expect(201);
    await forgotAndMailed();
    const { messageId } = await ctx.answered();
    await ctx.api.escalate(messageId).expect(201);
    await ctx.api.submit('self_check').expect(201);
    await ctx.api.submit('assessment').expect(201);
    await ctx.api.list().expect(200);
    const res = await ctx.api.erase().expect(200);
    expect(res.body).toEqual({
      deleted: {
        chatSessions: 1,
        messages: 2,
        escalations: 1,
        notifications: 0,
        quotas: 2,
        tokens: 2,
        submissions: 2,
        assessments: 1,
        files: 2,
        account: 1,
      },
      gradingJobs: 'erased',
    });
    await expectNothingLeft();
    expect(ctx.jobs.size).toBe(0);
  });

  it('admin deletion removes both tokens', async () => {
    await ctx.api.login().expect(201);
    await forgotAndMailed();
    await ctx.api.adminDelete(ctx.a.userId).expect(200);
    expect(await ctx.model('RefreshToken').countDocuments({})).toBe(0);
    expect(await ctx.model('ResetToken').countDocuments({})).toBe(0);
  });

  it('a used reset link takes the other links of the account with it', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    await ctx.model('ResetToken').create([
      { userId: ctx.a.userId, token: 'link-1', expiresAt },
      { userId: ctx.a.userId, token: 'link-2', expiresAt },
      { userId: ctx.admin.userId, token: 'link-khac', expiresAt },
    ]);
    await ctx.api.resetPassword('link-1').expect(201);
    await ctx.api.resetPassword('link-2').expect(400);
    await ctx.api.resetPassword('link-khac').expect(201);
  });

  it('logout removes the refresh token', async () => {
    await ctx.api.login().expect(201);
    await ctx.api.logout().expect(201);
    expect(await ctx.model('RefreshToken').countDocuments({})).toBe(0);
  });

  it('an escalation is erased after its session was deleted', async () => {
    const { sessionId, messageId } = await ctx.answered();
    await ctx.api.escalate(messageId).expect(201);
    await ctx.api.deleteSession(sessionId).expect(200);
    const before = await ctx.api.escalations().expect(200);
    expect(before.text).toContain(QUESTION);
    expect(before.text).not.toMatch(/askerRef/);
    expect(before.text).not.toContain(hmacRef(USER_REF_SECRET, ctx.a.userId));
    const res = await ctx.api.erase().expect(200);
    expect(res.body.deleted.escalations).toBe(1);
    expect((await ctx.api.escalations()).body).toEqual([]);
    await expectNothingLeft();
  });

  it('an old access token writes nothing after the erase', async () => {
    await ctx.api.erase().expect(200);
    expectAccountGone(await ctx.api.session());
    expectAccountGone(await ctx.api.submit('self_check'));
    expectAccountGone(await ctx.api.erase());
    await ctx.api.submit('assessment').expect(409);
    await expectNothingLeft();
    expect(ctx.jobs.size).toBe(0);
  });

  it('an old access token does not touch what an admin deletion keeps', async () => {
    await ctx.api.submit('assessment').expect(201);
    await ctx.api.adminDelete(ctx.a.userId).expect(200);
    expectAccountGone(await ctx.api.submit('self_check'));
    expectAccountGone(await ctx.api.session());
    const kept = await ctx.model('Submission').find();
    expect(kept.map(({ mode }) => mode)).toEqual(['assessment']);
    expect(await ctx.storage.read(kept[0].files[0].storageId)).not.toBeNull();
  });

  describe('a request in flight during the erase leaves nothing', () => {
    it('creating a chat session', async () => {
      const g = holdBefore(ctx.model('Assignment'), 'findById');
      const res = await eraseDuring(g, () => ctx.api.session());
      expectAccountGone(res);
      await expectNothingLeft();
    });

    it.each(['self_check', 'assessment'])(
      'a %s upload that is saving its file',
      async (mode) => {
        const g = holdBefore(ctx.storage, 'save');
        const res = await eraseDuring(g, () => ctx.api.submit(mode));
        expectAccountGone(res);
        await expectNothingLeft();
        expect(ctx.jobs.size).toBe(0);
      },
    );

    it.each(['self_check', 'assessment'])(
      'a %s submission whose answer from ai-api is lost',
      async (mode) => {
        ctx.ai.loseAnswer = true;
        const g = holdAi('assess');
        await eraseDuring(g, () => ctx.api.submit(mode));
        expect(ctx.jobs.size).toBe(1);
        await expectNothingLeft();
      },
    );

    it('an assessment upload that is counting the earlier ones', async () => {
      const g = holdBefore(ctx.model('Submission'), 'countDocuments');
      const res = await eraseDuring(g, () => ctx.api.submit('assessment'));
      expectAccountGone(res);
      await expectNothingLeft();
    });

    it("the lecturer's view of an assessment", async () => {
      await ctx.api.submit('assessment').expect(201);
      await ctx.api.list().expect(200);
      const { _id } = await ctx.model('Assessment').findOne();
      const g = holdBefore(ctx.model('Submission'), 'findById');
      const res = await eraseDuring(g, () => ctx.api.review(String(_id)));
      expect(res.status).toBe(404);
    });

    it('a lecturer who is closing an escalation', async () => {
      const { messageId } = await ctx.answered();
      const { body } = await ctx.api.escalate(messageId).expect(201);
      const g = holdBefore(ctx.model('Escalation'), 'updateOne');
      const res = await eraseDuring(g, () => ctx.api.close(body.id));
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('escalation_not_found');
      await expectNothingLeft();
    });

    it('a password change', async () => {
      const g = holdBefore(bcrypt, 'hash');
      const res = await eraseDuring(g, () => ctx.api.changePassword());
      expectAccountGone(res);
      await expectNothingLeft();
    });

    it('a password reset', async () => {
      await forgotAndMailed();
      const { token } = await ctx.model('ResetToken').findOne();
      const g = holdBefore(bcrypt, 'hash');
      const res = await eraseDuring(g, () => ctx.api.resetPassword(token));
      expect(res.status).toBe(400);
      await expectNothingLeft();
    });

    it('a self-check upload that is taking its quota', async () => {
      const g = holdBefore(ctx.model('SelfCheckQuota'), 'updateOne');
      const res = await eraseDuring(g, () => ctx.api.submit('self_check'));
      expectAccountGone(res);
      await expectNothingLeft();
    });

    it.each(['self_check', 'assessment'])(
      'a %s submission that is being sent to ai-api',
      async (mode) => {
        const g = holdAi('assess');
        await eraseDuring(g, () => ctx.api.submit(mode));
        expect(ctx.jobs.size).toBe(1);
        await expectNothingLeft();
      },
    );

    it('a question that is taking its quota', async () => {
      const sessionId = (await ctx.api.session()).body.data._id;
      const g = holdBefore(ctx.model('ChatQuota'), 'updateOne');
      const res = await eraseDuring(g, () => ctx.api.ask(sessionId));
      expectAccountGone(res);
      await expectNothingLeft();
    });

    // Câu thứ hai không tự tạo bộ đếm: câu thứ nhất vừa tạo lại nó và chưa kịp gỡ.
    it('two questions that are taking the same quota', async () => {
      const ids = [await ctx.api.session(), await ctx.api.session()].map(
        ({ body }) => body.data._id,
      );
      const asked = jest.fn(async () => undefined);
      ctx.gates.answer = asked;
      const quota = ctx.model('ChatQuota');
      const [first, second] = [0, 1].map(() => holdBefore(quota, 'updateOne'));
      const firstAnswer = ctx.api.ask(ids[0]).then((res) => res);
      await first.reached;
      const secondAnswer = ctx.api.ask(ids[1]).then((res) => res);
      await second.reached;
      await ctx.api.erase().expect(200);

      const confirm = holdBefore(ctx.model('User'), 'exists');
      first.release();
      await confirm.reached;
      second.release();
      expectAccountGone(await secondAnswer);
      confirm.release();
      expectAccountGone(await firstAnswer);
      expect(asked).not.toHaveBeenCalled();
      await expectNothingLeft();
    });

    it('a question that is being answered', async () => {
      const sessionId = (await ctx.api.session()).body.data._id;
      const g = holdAi('answer');
      await eraseDuring(g, () => ctx.api.ask(sessionId));
      await expectNothingLeft();
    });

    it('an escalation', async () => {
      const { messageId } = await ctx.answered();
      const g = holdBefore(ctx.model('Escalation'), 'create');
      const res = await eraseDuring(g, () => ctx.api.escalate(messageId));
      expect(res.status).toBe(404);
      await expectNothingLeft();
    });

    it("the lecturer's list that is reading a finished job", async () => {
      const { body } = await ctx.api.submit('assessment').expect(201);
      const g = holdAi('query');
      const res = await eraseDuring(g, () => ctx.api.list());
      expect(res.status).toBe(200);
      const left = { submissionId: body.id };
      expect(await ctx.model('Assessment').countDocuments(left)).toBe(0);
      await expectNothingLeft();
    });

    it("the lecturer's list that is sending a waiting submission", async () => {
      await ctx.api.submit('assessment').expect(201);
      ctx.jobs.clear();
      await ctx.model('Submission').updateMany({}, { $set: { jobId: null } });
      const g = holdAi('assess');
      await eraseDuring(g, () => ctx.api.list());
      expect(ctx.jobs.size).toBe(1);
      await expectNothingLeft();
    });

    it('a notice about an escalation', async () => {
      const { messageId } = await ctx.answered();
      const { body } = await ctx.api.escalate(messageId).expect(201);
      const g = holdBefore(ctx.model('Notification'), 'updateOne');
      const res = await eraseDuring(g, () => ctx.api.close(body.id));
      expect(res.status).toBe(404);
      await expectNothingLeft();
    });

    it('a login', async () => {
      const g = holdBefore(ctx.model('RefreshToken'), 'updateOne');
      const res = await eraseDuring(g, () => ctx.api.login());
      expectAccountGone(res);
      expect(res.headers['set-cookie']).toBeUndefined();
      await expectNothingLeft();
    });

    it('a token refresh', async () => {
      const login = await ctx.api.login().expect(201);
      const cookies = login.headers['set-cookie'] as unknown as string[];
      const refreshCookie = cookies.find((c) => c.startsWith('refreshToken='));
      const g = holdBefore(ctx.model('RefreshToken'), 'updateOne');
      const res = await eraseDuring(g, () =>
        ctx.api.refresh(refreshCookie.split(';')[0]),
      );
      expectAccountGone(res);
      await expectNothingLeft();
    });

    it('a password reset request', async () => {
      const g = holdBefore(ctx.model('ResetToken'), 'updateOne');
      const res = await eraseDuring(g, () => ctx.api.forgot());
      expect(res.status).toBe(201);
      const errors = jest.mocked(Logger.prototype.error).mock.calls;
      await eventually(() =>
        JSON.stringify(errors).includes('reset_mail_failed'),
      );
      expect(ctx.sendMail).not.toHaveBeenCalled();
      await expectNothingLeft();
    });
  });

  it('erases what was written just before the account disappeared', async () => {
    // Các request này kiểm tài khoản khi nó vẫn còn, sau khi dữ liệu của A đã bị xoá.
    const users = ctx.model('User');
    const original = users.deleteMany.bind(users);
    jest.spyOn(users, 'deleteMany').mockImplementationOnce((filter: any) => ({
      exec: async () => {
        await ctx.api.login().expect(201);
        const { messageId } = await ctx.answered();
        await ctx.api.escalate(messageId).expect(201);
        await ctx.api.submit('self_check').expect(201);
        await ctx.api.submit('assessment').expect(201);
        return original(filter).exec();
      },
    }));
    await ctx.api.erase().expect(200);
    await expectNothingLeft();
  });

  it('a student whose erase failed midway can renew the login and try again', async () => {
    const login = await ctx.api.login().expect(201);
    await ctx.api.submit('assessment').expect(201);
    jest
      .spyOn(ctx.model('Submission'), 'deleteMany')
      .mockImplementationOnce(() => {
        throw new Error('mongo down');
      });
    await ctx.api.erase().expect(500);

    const cookies = login.headers['set-cookie'] as unknown as string[];
    const refreshCookie = cookies.find((c) => c.startsWith('refreshToken='));
    await ctx.api.refresh(refreshCookie.split(';')[0]).expect(201);
    await ctx.api.erase().expect(200);
    await expectNothingLeft();
  });

  // Bài được gửi lại đúng lúc job cũ của nó vừa bị xoá ở ai-api.
  it('a job made while its mark is being drained keeps a mark', async () => {
    const sending = holdAi('assess');
    const submit = ctx.api.submit('assessment').then((res) => res);
    await sending.reached;
    const draining = holdAi('erased');
    const erase = ctx.api.erase().then((res) => res);
    await draining.reached;
    sending.release();
    await submit;
    expect(ctx.jobs.size).toBe(1);
    draining.release();
    const { body } = await erase;
    expect(body.gradingJobs).toBe('pending');
    await expectNothingLeft();
  });

  it('a retry answers pending while marks of the first call may remain', async () => {
    await ctx.api.submit('assessment').expect(201);
    ctx.ai.down = true;
    jest
      .spyOn(ctx.model('RefreshToken'), 'deleteMany')
      .mockImplementationOnce(() => {
        throw new Error('mongo down');
      });
    await ctx.api.erase().expect(500);
    expect(await ctx.model('Submission').countDocuments({})).toBe(0);
    const { body } = await ctx.api.erase().expect(200);
    expect(body.gradingJobs).toBe('pending');
    expect(ctx.jobs.size).toBe(1);
    await expectNothingLeft();
  });

  it('a retry answers erased when no mark remains', async () => {
    jest
      .spyOn(ctx.model('RefreshToken'), 'deleteMany')
      .mockImplementationOnce(() => {
        throw new Error('mongo down');
      });
    await ctx.api.erase().expect(500);
    const login = await ctx.api.login().expect(201);
    expect(login.text).not.toContain('eraseStartedAt');
    const { body } = await ctx.api.erase().expect(200);
    expect(body.gradingJobs).toBe('erased');
  });

  // Dữ liệu cá nhân mà lượt xoá của admin phải dọn; bài nộp và câu chuyển thì ở lại.
  const personalRows = async () => {
    const names = [
      'ChatSession',
      'Message',
      'Notification',
      'RefreshToken',
      'ResetToken',
    ];
    const counts: Record<string, number> = {};
    for (const name of names) {
      const count = await ctx.model(name).countDocuments({});
      if (count > 0) counts[name] = count;
    }
    return counts;
  };

  it('admin deletion erases what was written just before the account disappeared', async () => {
    const users = ctx.model('User');
    const original = users.findByIdAndDelete.bind(users);
    const write = async () => {
      await ctx.api.login().expect(201);
      await forgotAndMailed();
      const { messageId } = await ctx.answered();
      const { body } = await ctx.api.escalate(messageId).expect(201);
      await ctx.api.close(body.id).expect(200);
      expect(Object.keys(await personalRows())).toHaveLength(5);
    };
    jest.spyOn(users, 'findByIdAndDelete').mockImplementationOnce(
      (id: any, options: any) =>
        ({
          exec: async () => {
            await write();
            return original(id, options).exec();
          },
        }) as any,
    );
    await ctx.api.adminDelete(ctx.a.userId).expect(200);
    expect(await personalRows()).toEqual({});
  });

  it.each(['student', 'admin'])(
    'a question saved while its session is being deleted (%s) leaves no message',
    async (who) => {
      const { sessionId } = await ctx.answered();
      const g = holdBefore(ctx.model('ChatSession'), 'findByIdAndDelete');
      const all = holdBefore(ctx.model('ChatSession'), 'deleteMany');
      const deleting = (
        who === 'student'
          ? ctx.api.deleteSession(sessionId)
          : ctx.api.adminDelete(ctx.a.userId)
      ).then((res) => res);
      await Promise.race([g.reached, all.reached]);
      // Lượt xoá tin chạy song song (nếu có) đã xong trước khi câu hỏi được lưu.
      while ((await ctx.model('Message').countDocuments({ sessionId })) > 0) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await ctx.api.ask(sessionId).expect(200);
      g.release();
      all.release();
      expect((await deleting).status).toBe(200);
      expect(await ctx.model('Message').countDocuments({})).toBe(0);
    },
  );

  it('a session whose deletion failed can be deleted again', async () => {
    const { sessionId } = await ctx.answered();
    jest
      .spyOn(ctx.model('Message'), 'deleteMany')
      .mockImplementationOnce(() => {
        throw new Error('mongo down');
      });
    await ctx.api.deleteSession(sessionId).expect(500);
    await ctx.api.deleteSession(sessionId).expect(200);
    expect(await ctx.model('Message').countDocuments({})).toBe(0);
  });

  it('refuses an account that is no longer a student', async () => {
    await ctx.api.session().expect(201);
    await ctx
      .model('User')
      .updateOne({ _id: ctx.a.userId }, { $set: { role: Role.LECTURE } });
    const res = await ctx.api.erase().expect(403);
    expect(res.body.code).toBe('role_not_supported');
    expect(await ctx.model('ChatSession').countDocuments({})).toBe(1);
    expect(await ctx.model('User').countDocuments({})).toBe(3);
  });

  it.each([{ $ne: null }, null, '', 'not-an-id', 12])(
    'admin deletion with id %j deletes nothing',
    async (id) => {
      await ctx.answered();
      await ctx.api.adminDelete(id).expect(400);
      expect(await ctx.model('User').countDocuments({})).toBe(3);
      expect(await ctx.model('ChatSession').countDocuments({})).toBe(1);
      expect(await ctx.model('Message').countDocuments({})).toBe(2);
    },
  );

  it('a cookie holding a query operator opens no account', async () => {
    await ctx.api.login().expect(201);
    const res = await ctx.api.refresh(
      `refreshToken=${encodeURIComponent('j:{"$ne":null}')}`,
    );
    expect(res.status).toBe(400);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('the token schemas cast a string id', () => {
    for (const name of ['RefreshToken', 'ResetToken']) {
      const { userId } = ctx
        .model(name)
        .find({ userId: ctx.a.userId })
        .cast(ctx.model(name));
      expect(userId).toBeInstanceOf(Types.ObjectId);
    }
  });
});
