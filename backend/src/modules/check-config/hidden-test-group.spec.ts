import { Logger } from '@nestjs/common';
import * as request from 'supertest';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import {
  assignmentSeed,
  bootCheckConfigApp,
} from '../../../test/helpers/check-config-app';
import { newId } from '../../../test/helpers/fake-model';
import { makeZip } from '../../../test/helpers/make-zip';
import { bootSubmissionApp } from '../../../test/helpers/submission-app';

describe('Hidden test groups', () => {
  const assignA = newId();
  const lecturer = { userId: newId(), role: Role.LECTURE };
  const student = { userId: newId(), role: Role.USER };
  // Còn trong lecturerIds của bài nhưng vai trò đã đổi.
  const demoted = { userId: newId(), role: Role.USER };

  const assignment = () =>
    assignmentSeed({
      _id: assignA,
      courseId: newId(),
      lecturerIds: [lecturer.userId, demoted.userId],
      compileCommand: 'g++ -o a a.cpp',
      submitFiles: ['a.cpp'],
    });
  const group = (extra: object = {}): any => ({
    _id: newId(),
    assignmentId: assignA,
    name: 'Nhóm công khai',
    visibility: 'public',
    kind: 'io',
    compileCommand: null,
    compare: 'trim',
    storageId: newId(),
    filename: 'public.zip',
    size: 100,
    sha256: 'a'.repeat(64),
    caseNames: ['open_case'],
    uncompressedSize: 10,
    createdBy: lecturer.userId,
    createdAt: new Date('2026-12-11T08:00:00.000Z'),
    updatedAt: new Date('2026-12-11T08:00:00.000Z'),
    ...extra,
  });
  const hidden = () =>
    group({
      name: 'Nhóm bí mật',
      visibility: 'hidden',
      filename: 'secret.zip',
      caseNames: ['secret_case'],
    });
  const expectNoSecret = (body: unknown, secret: any) => {
    const text = JSON.stringify(body);
    for (const value of [
      secret._id,
      secret.name,
      secret.filename,
      secret.storageId,
      ...secret.caseNames,
    ]) {
      expect(text).not.toContain(value);
    }
  };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  describe('managing', () => {
    let ctx: Awaited<ReturnType<typeof bootCheckConfigApp>>;
    const boot = async (groups: object[] = [], criteria: object[] = []) => {
      ctx = await bootCheckConfigApp({
        assignments: [assignment()],
        groups,
        criteria,
      });
    };
    afterEach(() => ctx.app.close());

    const http = () => request(ctx.app.getHttpServer());
    const base = `/assignments/${assignA}/test-groups`;
    const zip = makeZip({ 'cases/secret_case/expected': '' });
    const list = (who = lecturer) =>
      http().get(base).set('Cookie', authCookie(who)).expect(200);
    const create = (fields: Record<string, string>) =>
      http()
        .post(base)
        .set('Cookie', authCookie(lecturer))
        .field({ name: 'Nhóm', kind: 'io', compare: 'trim', ...fields })
        .attach('file', zip, 'secret.zip');
    const patch = (id: string, body: object, who = lecturer) =>
      http().patch(`${base}/${id}`).set('Cookie', authCookie(who)).send(body);
    const remove = (id: string, who = lecturer) =>
      http().delete(`${base}/${id}`).set('Cookie', authCookie(who));

    it('lets a lecturer create a hidden group; the default stays public', async () => {
      await boot();
      const secret = await create({ visibility: 'hidden' }).expect(201);
      expect(secret.body.visibility).toBe('hidden');
      expect((await create({}).expect(201)).body.visibility).toBe('public');
      const listed = (await list()).body.map((g) => g.visibility);
      expect(listed.sort()).toEqual(['hidden', 'public']);
    });

    it('counts hidden groups towards the case limit', async () => {
      await boot([
        {
          ...hidden(),
          caseNames: Array.from({ length: 200 }, (_, i) => `c${i}`),
        },
      ]);
      const res = await create({}).expect(400);
      expect(res.body.code).toBe('invalid_test_group');
    });

    it.each([
      ['a student', student],
      ['a demoted lecturer still in lecturerIds', demoted],
    ])('shows %s nothing of a hidden group', async (_, who) => {
      const secret = hidden();
      await boot([group(), secret]);
      const { body } = await list(who);
      expect(body.map((g) => g.name)).toEqual(['Nhóm công khai']);
      expectNoSecret(body, secret);

      const answers = [
        await patch(secret._id, { name: 'x' }, who),
        await remove(secret._id, who),
        await http()
          .put(`${base}/${secret._id}/file`)
          .set('Cookie', authCookie(who))
          .attach('file', zip, 'new.zip'),
      ];
      for (const res of answers) {
        expect(res.status).toBe(403);
        expectNoSecret(res.body, secret);
      }
      expect(ctx.groupModel.docs).toHaveLength(2);
    });

    it.each(['public', 'hidden', null])(
      'never changes the visibility of a group (%s)',
      async (visibility) => {
        const secret = hidden();
        await boot([secret]);
        await patch(secret._id, { name: 'Mới', visibility }).expect(400);
        expect(ctx.groupModel.docs[0]).toMatchObject({
          name: 'Nhóm bí mật',
          visibility: 'hidden',
        });
      },
    );

    it('keeps a group that a criterion of the assignment uses', async () => {
      const secret = hidden();
      const free = group();
      const uses = (assignmentId: string, id: string) => ({
        _id: newId(),
        assignmentId,
        code: 'T1',
        evidence: 'tests',
        config: { groups: [id] },
      });
      await boot(
        [secret, free],
        [
          {
            _id: newId(),
            assignmentId: assignA,
            evidence: 'review',
            config: {},
          },
          uses(assignA, secret._id),
        ],
      );
      const res = await remove(secret._id).expect(409);
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'test_group_in_use',
        message: expect.any(String),
      });
      expect(ctx.groupModel.docs).toHaveLength(2);
      await remove(free._id).expect(204);

      ctx.criterionModel.docs.pop();
      await remove(secret._id).expect(204);
      expect(ctx.groupModel.docs).toHaveLength(0);
    });
  });

  it('stays out of the self-check request and of the submission view', async () => {
    const open = group();
    const secret = hidden();
    const ctx = await bootSubmissionApp({
      assignments: [assignment()],
      groups: [open, secret],
    });
    try {
      const res = await request(ctx.app.getHttpServer())
        .post(`/assignments/${assignA}/submissions`)
        .set('Cookie', authCookie(student))
        .field('mode', 'self_check')
        .attach('files', Buffer.from('int main() {}'), 'a.cpp')
        .expect(201);
      const [sent] = ctx.requestsTo('/v1/assessments');
      expect(sent.json.testGroups.map((g) => g.groupId)).toEqual([open._id]);
      expectNoSecret(sent.json, secret);
      expectNoSecret(res.body, secret);
      const read = await request(ctx.app.getHttpServer())
        .get(`/submissions/${res.body.id}`)
        .set('Cookie', authCookie(student))
        .expect(200);
      expectNoSecret(read.body, secret);
    } finally {
      await ctx.close();
    }
  });
});
