import * as request from 'supertest';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import {
  assignmentSeed,
  bootCheckConfigApp,
} from '../../../test/helpers/check-config-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { newId } from '../../../test/helpers/fake-model';

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

describe('Check config (HTTP)', () => {
  let ctx: Awaited<ReturnType<typeof bootCheckConfigApp>>;

  const contract = readContractJson('browser-contract/check-config-view.json');
  const assignA = contract.assignmentId;
  const courseA = newId();
  const lecturerA = { userId: newId(), role: Role.LECTURE };
  const lecturerB = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };
  const student = { userId: newId(), role: Role.USER };

  const seed = (extra: object = {}) =>
    assignmentSeed({
      _id: assignA,
      courseId: courseA,
      lecturerIds: [lecturerA.userId],
      ...extra,
    });
  const body = (extra: object = {}) => ({
    compileCommand: contract.compileCommand,
    submitFiles: contract.submitFiles,
    rules: contract.rules,
    ...extra,
  });
  const get = (who = student) =>
    request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/check-config`)
      .set('Cookie', authCookie(who));
  const put = (data: object, who = lecturerA) =>
    request(ctx.app.getHttpServer())
      .put(`/assignments/${assignA}/check-config`)
      .set('Cookie', authCookie(who))
      .send(data);

  afterEach(() => ctx.app.close());

  it('matches browser-contract/check-config-view.json', async () => {
    const { documentId, createdAt, ...starter } = contract.starter;
    ctx = await bootCheckConfigApp({
      assignments: [
        seed({
          compileCommand: contract.compileCommand,
          submitFiles: contract.submitFiles,
          rules: contract.rules,
          currentStarterId: documentId,
        }),
      ],
      documents: [
        {
          _id: documentId,
          assignmentId: assignA,
          kind: 'starter',
          createdAt: new Date(createdAt),
          ...starter,
        },
      ],
    });
    const res = await get().expect(200);
    expect(res.body).toEqual(contract);
  });

  it('hides a draft assignment from students and requires a cookie', async () => {
    ctx = await bootCheckConfigApp({
      assignments: [seed({ status: 'draft' })],
    });
    await get().expect(404);
    await get(lecturerA).expect(200);
    await request(ctx.app.getHttpServer())
      .get(`/assignments/${assignA}/check-config`)
      .expect(401);
  });

  describe('on a new assignment', () => {
    beforeEach(async () => {
      ctx = await bootCheckConfigApp({ assignments: [seed()] });
    });

    it('is empty and not ready', async () => {
      const res = await get().expect(200);
      expect(res.body).toEqual({
        assignmentId: assignA,
        compileCommand: null,
        submitFiles: [],
        rules: { allowedIncludes: [], bannedPatterns: [] },
        starter: null,
        ready: false,
      });
    });

    it('stores the whole block and becomes ready', async () => {
      const res = await put(
        body({ compileCommand: `  ${contract.compileCommand} ` }),
      ).expect(200);
      expect(res.body).toEqual({ ...contract, starter: null });
      expect(ctx.assignmentModel.docs[0]).toMatchObject(body());
      expect((await get()).body).toEqual(res.body);
    });

    it('lets an admin change the config', async () => {
      const res = await put(body(), admin).expect(200);
      expect(res.body.ready).toBe(true);
    });

    it('is not ready without a compile command or without submit files', async () => {
      const noCommand = await put(body({ compileCommand: null })).expect(200);
      expect(noCommand.body).toMatchObject({
        compileCommand: null,
        ready: false,
      });
      const noFiles = await put(body({ submitFiles: [] })).expect(200);
      expect(noFiles.body.ready).toBe(false);
    });

    it.each([
      [{ compileCommand: 'g++ a.cpp' }, 'invalid_compile_command'],
      [{ compileCommand: '' }, 'invalid_compile_command'],
      [{ submitFiles: ['a.exe'] }, 'invalid_submit_files'],
      [
        { rules: { allowedIncludes: [], bannedPatterns: ['rule:x'] } },
        'invalid_rules',
      ],
    ])('rejects %j', async (change, code) => {
      const res = await put(body(change)).expect(400);
      expect(res.body).toEqual(err(400, code));
      expect(ctx.assignmentModel.docs[0].compileCommand).toBeNull();
    });

    it.each([
      [{ rules: undefined }],
      [{ rules: null }],
      [{ rules: [] }],
      [{ rules: { allowedIncludes: [] } }],
      [{ rules: { allowedIncludes: [1], bannedPatterns: [] } }],
      [{ submitFiles: 'a.cpp' }],
      [{ submitFiles: undefined }],
      [{ compileCommand: undefined }],
      [{ compileCommand: 5 }],
      [{ compileCommand: 'g++ -o a '.padEnd(2001, 'x') }],
    ])('rejects the malformed body %j with 400', async (change) => {
      const res = await put(body(change)).expect(400);
      expect(res.body.code).toBeUndefined();
    });

    it('answers 403 to students and lecturers of other assignments', async () => {
      await put(body(), student).expect(403);
      await put(body(), lecturerB).expect(403);
      expect(ctx.assignmentModel.docs[0].compileCommand).toBeNull();
    });
  });
});
