import { createHash } from 'crypto';
import { Logger } from '@nestjs/common';
import * as request from 'supertest';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import {
  assignmentSeed,
  bootCheckConfigApp,
} from '../../../test/helpers/check-config-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { newId } from '../../../test/helpers/fake-model';
import { makeZip } from '../../../test/helpers/make-zip';

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

const names = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`);
const casesZip = (caseNames: string[]) =>
  makeZip(
    Object.fromEntries(caseNames.map((name) => [`cases/${name}/expected`, ''])),
  );

describe('Test groups (HTTP)', () => {
  let ctx: Awaited<ReturnType<typeof bootCheckConfigApp>>;

  const contract = readContractJson('browser-contract/test-groups.json');
  const assignA = contract[0].assignmentId;
  const assignB = newId();
  const lecturerA = { userId: newId(), role: Role.LECTURE };
  const lecturerB = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };
  // Từng là giảng viên của bài, còn trong lecturerIds nhưng vai trò đã đổi.
  const demoted = { userId: newId(), role: Role.USER };
  const student = { userId: newId(), role: Role.USER };
  const DRIVER_COMMAND = 'g++ -o driver driver.cpp charging.cpp';

  const group = (extra: object = {}): any => ({
    _id: newId(),
    assignmentId: assignA,
    name: 'Nhóm',
    visibility: 'public',
    kind: 'io',
    compileCommand: null,
    compare: 'trim',
    storageId: newId(),
    filename: 'old.zip',
    size: 100,
    sha256: 'a'.repeat(64),
    caseNames: ['old'],
    uncompressedSize: 10,
    createdBy: lecturerA.userId,
    createdAt: new Date('2026-12-11T08:00:00.000Z'),
    updatedAt: new Date('2026-12-11T08:00:00.000Z'),
    ...extra,
  });

  const boot = async (groups: object[] = []) => {
    ctx = await bootCheckConfigApp({
      assignments: [
        assignmentSeed({
          _id: assignA,
          courseId: newId(),
          lecturerIds: [lecturerA.userId, demoted.userId],
          compileCommand: contract[0].effectiveCompileCommand,
        }),
        assignmentSeed({
          _id: assignB,
          courseId: newId(),
          lecturerIds: [lecturerB.userId],
        }),
      ],
      groups,
    });
  };

  const http = () => request(ctx.app.getHttpServer());
  const base = `/assignments/${assignA}/test-groups`;
  const list = async (who = lecturerA) =>
    (await http().get(base).set('Cookie', authCookie(who)).expect(200)).body;
  const create = (
    fields: Record<string, string> = {},
    zip: Buffer = casesZip(['one']),
    who = lecturerA,
    filename = 'tests.zip',
  ) =>
    http()
      .post(base)
      .set('Cookie', authCookie(who))
      .field({ name: 'Cơ bản', kind: 'io', compare: 'exact', ...fields })
      .attach('file', zip, { filename, contentType: 'application/zip' });
  const patch = (id: string, body: object, who = lecturerA) =>
    http().patch(`${base}/${id}`).set('Cookie', authCookie(who)).send(body);
  const replace = (id: string, zip: Buffer, who = lecturerA) =>
    http()
      .put(`${base}/${id}/file`)
      .set('Cookie', authCookie(who))
      .attach('file', zip, { filename: 'new.zip' });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(async () => {
    await ctx.app.close();
    jest.restoreAllMocks();
  });

  it('matches browser-contract/test-groups.json', async () => {
    const [{ id, effectiveCompileCommand, createdAt, updatedAt, ...fields }] =
      contract;
    expect(effectiveCompileCommand).toBeTruthy();
    await boot([
      group({
        ...fields,
        _id: id,
        createdAt: new Date(createdAt),
        updatedAt: new Date(updatedAt),
      }),
    ]);
    expect(await list(student)).toEqual(contract);
  });

  it('lists groups by creation time and hides hidden ones from students', async () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day));
    await boot([
      group({ name: 'late', createdAt: at(3) }),
      group({ name: 'secret', visibility: 'hidden', createdAt: at(2) }),
      group({ name: 'early', createdAt: at(1) }),
      group({ name: 'other', assignmentId: assignB }),
    ]);
    const listed = async (who: typeof student) =>
      (await list(who)).map((g) => g.name);
    expect(await listed(student)).toEqual(['early', 'late']);
    expect(await listed(lecturerB)).toEqual(['early', 'late']);
    expect(await listed(demoted)).toEqual(['early', 'late']);
    expect(await listed(admin)).toEqual(['early', 'secret', 'late']);
    expect(await listed(lecturerA)).toEqual(['early', 'secret', 'late']);
  });

  it('answers 404 to a student for a draft assignment', async () => {
    await boot([group()]);
    ctx.assignmentModel.docs[0].status = 'draft';
    await http().get(base).set('Cookie', authCookie(student)).expect(404);
    expect(await list()).toHaveLength(1);
  });

  // ✔️ là hai code point; ai-api đếm cả U+FE0F và nhận tối đa 100.
  it('counts the name in code points when creating and changing', async () => {
    const g = group();
    await boot([g]);
    const name = (letters: number) => 'x'.repeat(letters) + '\u2714\ufe0f';
    await create({ name: name(99) }).expect(400);
    await patch(g._id, { name: name(99) }).expect(400);
    expect(ctx.groupModel.docs.map((d) => d.name)).toEqual(['Nhóm']);
    await create({ name: name(98) }).expect(201);
    await patch(g._id, { name: name(98) }).expect(200);
  });

  describe('POST', () => {
    it('stores an io group', async () => {
      await boot();
      const zip = makeZip({
        'cases/usage/expected': '',
        'cases/usage/exit_code': '1',
        'cases/sample/expected': 'ok',
      });
      const res = await create({}, zip).expect(201);
      expect(res.body).toMatchObject({
        assignmentId: assignA,
        name: 'Cơ bản',
        visibility: 'public',
        kind: 'io',
        compare: 'exact',
        compileCommand: null,
        effectiveCompileCommand: contract[0].effectiveCompileCommand,
        filename: 'tests.zip',
        size: zip.length,
        caseNames: ['sample', 'usage'],
      });
      expect(res.body.uncompressedSize).toBeUndefined();
      expect(ctx.groupModel.docs[0]).toMatchObject({
        sha256: createHash('sha256').update(zip).digest('hex'),
        uncompressedSize: 3,
        createdBy: lecturerA.userId,
      });
      const { storageId } = ctx.groupModel.docs[0];
      expect(ctx.storage.files.get(storageId)).toEqual(zip);
      expect(ctx.storage.metadata.get(storageId)).toMatchObject({
        assignmentId: assignA,
        kind: 'test-group',
      });
    });

    it('stores a driver group with its own command', async () => {
      await boot();
      const zip = makeZip({
        'src/driver.cpp': 'int main() {}',
        'cases/a/expected': '',
      });
      const res = await create(
        { kind: 'driver', compileCommand: DRIVER_COMMAND },
        zip,
      ).expect(201);
      expect(res.body).toMatchObject({
        compileCommand: DRIVER_COMMAND,
        effectiveCompileCommand: DRIVER_COMMAND,
      });
    });

    it('keeps a Vietnamese file name readable', async () => {
      await boot();
      const res = await create({}, undefined, lecturerA, 'Bộ test.zip');
      expect(res.body.filename).toBe('Bộ test.zip');
    });

    it('treats an empty compile command as none', async () => {
      await boot();
      const res = await create({ compileCommand: '' }).expect(201);
      expect(res.body.compileCommand).toBeNull();
    });

    it('accepts a 1500 character compile command and rejects 2001', async () => {
      await boot();
      const command = (length: number) => 'g++ -o a '.padEnd(length, 'x');
      await create({ compileCommand: command(1500) }).expect(201);
      await create({ compileCommand: command(2001) }).expect(400);
      expect(ctx.groupModel.docs).toHaveLength(1);
    });

    it.each<[string, Record<string, string>, Buffer, string]>([
      [
        'a hidden group',
        { visibility: 'hidden' },
        casesZip(['one']),
        'visibility_not_supported',
      ],
      [
        'a driver group without a command',
        { kind: 'driver' },
        makeZip({ 'src/d.cpp': '', 'cases/a/expected': '' }),
        'invalid_test_group',
      ],
      [
        'a bad compile command',
        { compileCommand: 'g++ a.cpp' },
        casesZip(['one']),
        'invalid_compile_command',
      ],
      ['an unsafe zip', {}, makeZip({ '../x': '' }), 'invalid_zip'],
      ['a file that is not a zip', {}, Buffer.from('hi'), 'invalid_zip'],
    ])('rejects %s and stores nothing', async (_, fields, zip, code) => {
      await boot();
      const res = await create(fields, zip).expect(400);
      expect(res.body).toEqual(err(400, code));
      expect(ctx.groupModel.docs).toHaveLength(0);
      expect(ctx.storage.files.size).toBe(0);
    });

    it('names the case with a wrong layout', async () => {
      await boot();
      const res = await create(
        {},
        makeZip({ 'cases/broken/input': 'x' }),
      ).expect(400);
      expect(res.body).toEqual(err(400, 'invalid_test_group'));
      expect(res.body.message).toContain('cases/broken');
    });

    it.each([
      [{ name: '' }],
      [{ name: 'x'.repeat(101) }],
      [{ kind: 'other' }],
      [{ compare: 'fuzzy' }],
      [{ visibility: 'secret' }],
    ])('rejects the malformed fields %j', async (fields) => {
      await boot();
      await create(fields).expect(400);
      expect(ctx.storage.files.size).toBe(0);
    });

    it('answers 400 invalid_zip when the file part is missing', async () => {
      await boot();
      const res = await http()
        .post(base)
        .set('Cookie', authCookie(lecturerA))
        .field({ name: 'a', kind: 'io', compare: 'trim' })
        .expect(400);
      expect(res.body).toEqual(err(400, 'invalid_zip'));
    });

    it('allows 50 groups', async () => {
      await boot(Array.from({ length: 49 }, () => group({ caseNames: [] })));
      await create().expect(201);
      const res = await create().expect(400);
      expect(res.body).toEqual(err(400, 'invalid_test_group'));
      expect(ctx.storage.files.size).toBe(1);
    });

    it('limits the cases of all groups together to 200', async () => {
      await boot([
        group({ caseNames: names(150) }),
        group({ assignmentId: assignB, caseNames: names(200) }),
      ]);
      const res = await create({}, casesZip(names(51))).expect(400);
      expect(res.body).toEqual(err(400, 'invalid_test_group'));
      expect(res.body.message).toContain('200');
      expect(ctx.storage.files.size).toBe(0);
      await create({}, casesZip(names(50))).expect(201);
    });

    it('limits the uncompressed bytes of all groups together', async () => {
      const zip = makeZip({ 'cases/a/expected': '12345' });
      await boot([group({ uncompressedSize: 104_857_600 - 4 })]);
      const res = await create({}, zip).expect(400);
      expect(res.body).toEqual(err(400, 'invalid_test_group'));
      expect(ctx.storage.files.size).toBe(0);
      ctx.groupModel.docs[0].uncompressedSize = 104_857_600 - 5;
      await create({}, zip).expect(201);
    });

    it('removes the stored file when creating the record fails', async () => {
      await boot();
      ctx.groupModel.create.mockRejectedValueOnce(new Error('db down'));
      await create().expect(500);
      expect(ctx.storage.files.size).toBe(0);
    });
  });

  describe('PATCH', () => {
    it('changes the sent fields only', async () => {
      const g = group({ kind: 'driver', compileCommand: DRIVER_COMMAND });
      await boot([g]);
      const res = await patch(g._id, { name: 'Mới' }).expect(200);
      expect(res.body).toMatchObject({
        name: 'Mới',
        compare: 'trim',
        compileCommand: DRIVER_COMMAND,
      });
      await patch(g._id, { compare: 'exact' }).expect(200);
      expect(ctx.groupModel.docs[0]).toMatchObject({
        name: 'Mới',
        compare: 'exact',
        compileCommand: DRIVER_COMMAND,
      });
    });

    it.each([null, '', '  '])(
      'refuses to clear the command of a driver group with %j',
      async (compileCommand) => {
        const g = group({ kind: 'driver', compileCommand: DRIVER_COMMAND });
        await boot([g]);
        const res = await patch(g._id, { name: 'x', compileCommand });
        expect(res.status).toBe(400);
        expect(res.body).toEqual(err(400, 'invalid_test_group'));
        expect(ctx.groupModel.docs[0]).toMatchObject({
          name: 'Nhóm',
          compileCommand: DRIVER_COMMAND,
        });
      },
    );

    it('falls back to the assignment command when an io group clears its own', async () => {
      const g = group({ compileCommand: 'g++ -o x x.cpp' });
      await boot([g]);
      const res = await patch(g._id, { compileCommand: null }).expect(200);
      expect(res.body.compileCommand).toBeNull();
      expect(res.body.effectiveCompileCommand).toBe(
        contract[0].effectiveCompileCommand,
      );
    });

    it.each([
      [{ name: '' }],
      [{ name: null }],
      [{ compare: null }],
      [{ compileCommand: 'clang++ -o a a.cpp' }],
    ])('rejects %j', async (body) => {
      const g = group();
      const before = { ...g };
      await boot([g]);
      await patch(g._id, body).expect(400);
      expect(ctx.groupModel.docs[0]).toEqual(before);
    });
  });

  describe('PUT file', () => {
    it('replaces the file and its facts, keeping the old file', async () => {
      const g = group();
      const oldStorageId = g.storageId;
      await boot([g]);
      ctx.storage.files.set(oldStorageId, Buffer.from('old'));
      const zip = casesZip(['b', 'a']);
      const res = await replace(g._id, zip).expect(200);
      expect(res.body).toMatchObject({
        id: g._id,
        name: 'Nhóm',
        filename: 'new.zip',
        size: zip.length,
        caseNames: ['a', 'b'],
      });
      const saved = ctx.groupModel.docs[0];
      expect(saved.storageId).not.toBe(oldStorageId);
      expect(saved).toMatchObject({
        sha256: createHash('sha256').update(zip).digest('hex'),
        uncompressedSize: 0,
      });
      expect(ctx.storage.files.get(saved.storageId)).toEqual(zip);
      expect(ctx.storage.files.has(oldStorageId)).toBe(true);
    });

    it('does not count the replaced file towards the case limit', async () => {
      const g = group({ caseNames: names(150) });
      await boot([g]);
      await replace(g._id, casesZip(names(200))).expect(200);
      ctx.groupModel.docs.push(group({ caseNames: ['x'] }));
      const res = await replace(g._id, casesZip(names(200))).expect(400);
      expect(res.body).toEqual(err(400, 'invalid_test_group'));
      expect(ctx.storage.files.size).toBe(1);
    });

    it('checks the layout against the kind of the group', async () => {
      const g = group({ kind: 'driver', compileCommand: DRIVER_COMMAND });
      await boot([g]);
      const res = await replace(g._id, casesZip(['a'])).expect(400);
      expect(res.body).toEqual(err(400, 'invalid_test_group'));
      expect(ctx.storage.files.size).toBe(0);
    });
  });

  it('deletes a group but keeps its file', async () => {
    const g = group();
    await boot([g]);
    ctx.storage.files.set(g.storageId, Buffer.from('old'));
    const remove = () =>
      http().delete(`${base}/${g._id}`).set('Cookie', authCookie(lecturerA));
    await remove().expect(204);
    expect(await list()).toEqual([]);
    expect(ctx.storage.files.size).toBe(1);
    await remove().expect(404);
  });

  it('answers 404 for a group of another assignment and for a bad id', async () => {
    const other = group({ assignmentId: assignB });
    const before = { ...other };
    await boot([other]);
    for (const id of [other._id, 'not-an-id']) {
      await patch(id, { name: 'x' }).expect(404);
      await replace(id, casesZip(['a'])).expect(404);
      await http()
        .delete(`${base}/${id}`)
        .set('Cookie', authCookie(lecturerA))
        .expect(404);
    }
    expect(ctx.groupModel.docs).toEqual([before]);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('lets an admin create, change, replace and delete a group', async () => {
    await boot();
    const { id } = (await create({}, undefined, admin).expect(201)).body;
    await patch(id, { name: 'x' }, admin).expect(200);
    await replace(id, casesZip(['a']), admin).expect(200);
    await http()
      .delete(`${base}/${id}`)
      .set('Cookie', authCookie(admin))
      .expect(204);
  });

  it('answers 403 to students and lecturers of other assignments', async () => {
    const g = group();
    await boot([g]);
    for (const who of [student, lecturerB]) {
      await create({}, undefined, who).expect(403);
      await patch(g._id, { name: 'x' }, who).expect(403);
      await replace(g._id, casesZip(['a']), who).expect(403);
      await http()
        .delete(`${base}/${g._id}`)
        .set('Cookie', authCookie(who))
        .expect(403);
    }
    expect(ctx.groupModel.docs).toHaveLength(1);
    expect(ctx.storage.files.size).toBe(0);
  });
});
