import { Logger } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import * as request from 'supertest';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Course } from 'src/model/schemas/course.schema';
import { Role } from 'src/model/schemas/user.schema';
import { authCookie } from '../../../test/helpers/auth';
import {
  assignmentSeed,
  bootCheckConfigApp,
} from '../../../test/helpers/check-config-app';
import { newId } from '../../../test/helpers/fake-model';
import { makeZip } from '../../../test/helpers/make-zip';
import { AiClientService } from '../ai/ai-client.service';
import { AssignmentController } from '../assignment/assignment.controller';
import { AssignmentService } from '../assignment/assignment.service';
import { SpecVersionService } from '../assignment/spec-version.service';
import { ConsentService } from '../me/consent.service';
import { NotificationService } from '../notification/notification.service';

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

describe('Starter kit (HTTP)', () => {
  let ctx: Awaited<ReturnType<typeof bootCheckConfigApp>>;

  const assignA = newId();
  const courseA = newId();
  const lecturerA = { userId: newId(), role: Role.LECTURE };
  const lecturerB = { userId: newId(), role: Role.LECTURE };
  const admin = { userId: newId(), role: Role.ADMIN };
  const student = { userId: newId(), role: Role.USER };
  const goodZip = makeZip({
    'initial/main.cpp': 'int main() {}\n',
    'initial/charging.h': '#pragma once\n',
  });

  const boot = async (opts?: Parameters<typeof bootCheckConfigApp>[1]) => {
    ctx = await bootCheckConfigApp(
      {
        assignments: [
          assignmentSeed({
            _id: assignA,
            courseId: courseA,
            lecturerIds: [lecturerA.userId],
          }),
        ],
      },
      opts,
    );
  };
  const http = () => request(ctx.app.getHttpServer());
  const url = `/assignments/${assignA}/starter`;
  const upload = (zip: Buffer, who = lecturerA, filename = 'initial.zip') =>
    http()
      .put(url)
      .set('Cookie', authCookie(who))
      .attach('file', zip, { filename, contentType: 'application/zip' });
  const starterOfConfig = async () =>
    (
      await http()
        .get(`/assignments/${assignA}/check-config`)
        .set('Cookie', authCookie(student))
        .expect(200)
    ).body.starter;
  const expectNothingStored = () => {
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.documentModel.docs).toHaveLength(0);
    expect(ctx.assignmentModel.docs[0].currentStarterId).toBeNull();
  };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(async () => {
    await ctx.app.close();
    jest.restoreAllMocks();
  });

  it('stores each upload as a new version and points the assignment to it', async () => {
    await boot();
    const first = await upload(goodZip).expect(200);
    expect(first.body).toMatchObject({
      documentId: expect.any(String),
      filename: 'initial.zip',
      size: goodZip.length,
      version: 1,
    });
    const doc = ctx.documentModel.docs[0];
    expect(doc).toEqual({
      _id: first.body.documentId,
      courseId: expect.anything(),
      filename: 'initial.zip',
      url: '',
      mimetype: 'application/zip',
      size: goodZip.length,
      userId: lecturerA.userId,
      assignmentId: assignA,
      kind: 'starter',
      version: 1,
      storageId: expect.any(String),
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
    expect(ctx.storage.files.get(doc.storageId)).toEqual(goodZip);
    expect(ctx.storage.metadata.get(doc.storageId)).toEqual({
      filename: 'initial.zip',
      assignmentId: assignA,
      kind: 'starter',
    });

    const second = await upload(goodZip, lecturerA, 'Khung mới.zip');
    expect(second.body).toMatchObject({
      version: 2,
      filename: 'Khung mới.zip',
    });
    expect(ctx.assignmentModel.docs[0].currentStarterId).toBe(
      second.body.documentId,
    );
    expect(await starterOfConfig()).toEqual(second.body);
    expect(ctx.storage.files.size).toBe(2);
  });

  describe('when an older upload finishes after a newer one took its version', () => {
    // Giữ lần tải đầu (version 1) ở bước tạo bản ghi cho tới khi gọi release().
    const holdFirstUpload = async () => {
      const create = ctx.documentModel.create.getMockImplementation();
      let release: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const reached = new Promise<void>((resolve) =>
        ctx.documentModel.create.mockImplementationOnce(async (data) => {
          resolve();
          await released;
          return create(data);
        }),
      );
      const response = upload(goodZip).then((res) => res);
      await reached;
      return { response, release };
    };

    it('keeps the newer starter kit and answers 409 to the older upload', async () => {
      await boot();
      const older = await holdFirstUpload();
      const newer = await upload(goodZip).expect(200);
      expect(newer.body.version).toBe(2);
      older.release();
      const refused = await older.response;
      expect(refused.status).toBe(409);
      expect(refused.body).toEqual(err(409, 'starter_upload_conflict'));
      expect(await starterOfConfig()).toEqual(newer.body);
      // Lượt bị từ chối không để lại bản ghi hay file nào.
      expect(ctx.documentModel.docs.map((d) => d._id)).toEqual([
        newer.body.documentId,
      ]);
      expect([...ctx.storage.files.keys()]).toEqual([
        ctx.documentModel.docs[0].storageId,
      ]);
    });

    it('still answers 409 and logs when the refused upload cannot be removed', async () => {
      await boot();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const older = await holdFirstUpload();
      await upload(goodZip).expect(200);
      jest
        .spyOn(ctx.storage, 'delete')
        .mockRejectedValueOnce(new Error('gridfs down'));
      older.release();
      expect((await older.response).body.code).toBe('starter_upload_conflict');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('gridfs down'));
    });

    it('does not answer 200 when the newer upload failed and nothing was applied', async () => {
      await boot();
      const older = await holdFirstUpload();
      ctx.documentModel.create.mockRejectedValueOnce(new Error('db down'));
      await upload(goodZip).expect(500);
      older.release();
      expect((await older.response).status).toBe(409);
      expect(await starterOfConfig()).toBeNull();
    });
  });

  it.each([
    ['an unsafe path', makeZip({ '../x': 'x' })],
    ['a file that is not a zip', Buffer.from('hello')],
    [
      'a path that is both a file and a folder',
      makeZip({ a: 'x', 'a/b': 'x' }),
    ],
    [
      '201 files',
      makeZip(
        Object.fromEntries(
          Array.from({ length: 201 }, (_, i) => [`f${i}.h`, '']),
        ),
      ),
    ],
  ])('rejects %s and stores nothing', async (_, zip) => {
    await boot();
    const res = await upload(zip).expect(400);
    expect(res.body).toEqual(err(400, 'invalid_zip'));
    expectNothingStored();
  });

  it('answers 400 invalid_zip when the file part is missing', async () => {
    await boot();
    const res = await http()
      .put(url)
      .set('Cookie', authCookie(lecturerA))
      .field('x', 'y')
      .expect(400);
    expect(res.body).toEqual(err(400, 'invalid_zip'));
  });

  it('accepts a zip made on macOS', async () => {
    await boot();
    await upload(
      makeZip({
        'initial/': '',
        'initial/.DS_Store': 'junk',
        'initial/main.cpp': 'int main() {}\n',
        '__MACOSX/initial/._main.cpp': 'junk',
      }),
    ).expect(200);
  });

  it('answers 413 above the size limit', async () => {
    await boot({ testZipMaxBytes: 1024 });
    await upload(
      makeZip({ 'main.cpp': 'x'.repeat(2000) }, { method: 0 }),
    ).expect(413);
    expectNothingStored();
  });

  it('removes the stored file when creating the record fails', async () => {
    await boot();
    ctx.documentModel.create.mockRejectedValueOnce(new Error('db down'));
    await upload(goodZip).expect(500);
    expectNothingStored();
  });

  it('logs why the stored file could not be removed', async () => {
    await boot();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    ctx.documentModel.create.mockRejectedValueOnce(new Error('db down'));
    jest
      .spyOn(ctx.storage, 'delete')
      .mockRejectedValueOnce(new Error('gridfs down'));
    await upload(goodZip).expect(500);
    const [storageId] = ctx.storage.files.keys();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(storageId));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('gridfs down'));
  });

  it('lets an admin upload and detach', async () => {
    await boot();
    await upload(goodZip, admin).expect(200);
    await http().delete(url).set('Cookie', authCookie(admin)).expect(204);
  });

  it('detaches the starter kit but keeps its file and record', async () => {
    await boot();
    await upload(goodZip).expect(200);
    await http().delete(url).set('Cookie', authCookie(lecturerA)).expect(204);
    expect(await starterOfConfig()).toBeNull();
    expect(ctx.storage.files.size).toBe(1);
    expect(ctx.documentModel.docs).toHaveLength(1);
    await http().delete(url).set('Cookie', authCookie(lecturerA)).expect(204);
  });

  it('answers 403 to students and lecturers of other assignments', async () => {
    await boot();
    for (const who of [student, lecturerB]) {
      await upload(goodZip, who).expect(403);
      await http().delete(url).set('Cookie', authCookie(who)).expect(403);
    }
    expectNothingStored();
  });

  it('does not appear among the spec versions', async () => {
    await boot({
      extra: {
        controllers: [AssignmentController],
        providers: [
          SpecVersionService,
          { provide: AssignmentService, useValue: {} },
          { provide: AiClientService, useValue: {} },
          { provide: ConsentService, useValue: {} },
          { provide: NotificationService, useValue: {} },
          { provide: getModelToken(ChatSession.name), useValue: {} },
          { provide: getModelToken(Course.name), useValue: {} },
        ],
      },
    });
    await upload(goodZip).expect(200);
    const res = await http()
      .get(`/assignments/${assignA}/spec-versions`)
      .set('Cookie', authCookie(lecturerA))
      .expect(200);
    expect(res.body).toEqual([]);
  });
});
