import { Logger } from '@nestjs/common';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { FakeFileStorage } from '../../../test/helpers/fake-file-storage';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  LecturerLoopSeed,
  seedLecturerLoop,
} from '../../../test/helpers/lecturer-loop-app';
import { describeMongo } from '../../../test/helpers/mongo-test';
import { NotificationController } from '../notification/notification.controller';
import { NotificationService } from '../notification/notification.service';
import { FileStorage } from '../storage/file-storage';
import { AssignmentManageGuard } from './assignment-access';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';
import { SpecVersionService } from './spec-version.service';

describeMongo('Confirming a new spec version (MongoDB)', (uri) => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;
  let next: string;
  let classmates: string[];

  // Bài A đang ở bản 2; bản 3 đã nạp xong, có diff và tóm tắt nháp.
  beforeEach(async () => {
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    loop = await bootLecturerLoop(
      {
        controllers: [AssignmentController, NotificationController],
        providers: [
          AssignmentService,
          AssignmentManageGuard,
          SpecVersionService,
          NotificationService,
          { provide: FileStorage, useValue: new FakeFileStorage() },
        ],
      },
      uri,
    );
    seed = await seedLecturerLoop(loop);
    next = newId();
    await loop.model(DocumentFile).insertMany([
      {
        _id: next,
        assignmentId: seed.assignmentA,
        courseId: seed.courseId,
        kind: 'spec',
        version: 3,
        format: 'md',
        filename: 'b.md',
        mimetype: 'text/markdown',
        size: 1,
        userId: seed.lecturer.userId,
        ingestStatus: 'ready',
        previousDocumentId: seed.specA,
        versionDiff: {
          previousDocumentId: seed.specA,
          previousVersion: 2,
          sections: [],
          unchangedCount: 4,
          truncated: false,
        },
        changeSummary: { text: 'Nháp', source: 'llm', status: 'draft' },
      },
    ]);
    classmates = [seed.student.userId, newId(), newId(), newId(), newId()];
    await chat(classmates);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await loop?.close();
  });

  const chat = (userIds: string[]) =>
    loop.model(ChatSession).insertMany(
      userIds.map((userId) => ({
        userId,
        courseId: seed.courseId,
        title: 'Phiên',
        assignmentId: seed.assignmentA,
      })),
    );
  const specs = () => `/assignments/${seed.assignmentA}/spec-versions`;
  const confirm = async (changeSummary?: string) => {
    const r = await loop.call(
      seed.lecturer,
      'POST',
      `${specs()}/${next}/confirm`,
      { protectedIdentifiers: [], changeSummary },
    );
    expect(r.status).toBe(200);
  };
  const setStatus = (status: string) =>
    loop.model(Assignment).updateOne({ _id: seed.assignmentA }, { status });
  const told = async () =>
    (await loop.model(Notification).find().exec())
      .map((n: any) => String(n.userId))
      .sort();

  it('shows the stored diff, and lists versions, from real documents', async () => {
    const list = await loop.call(seed.lecturer, 'GET', specs());
    expect(list.json.map((v: any) => v.version)).toEqual([3, 2]);
    const diff = await loop.call(
      seed.lecturer,
      'GET',
      `${specs()}/${next}/diff`,
    );
    expect(diff.json).toMatchObject({
      previous: { documentId: seed.specA, version: 2 },
      state: 'ready',
      unchangedCount: 4,
      changeSummary: { text: 'Nháp', source: 'llm', status: 'draft' },
    });
    await confirm('Đổi ví dụ 2.');
    const seen = await loop.call(
      seed.student,
      'GET',
      `/assignments/${seed.assignmentA}`,
    );
    expect(seen.json.currentSpec).toMatchObject({
      documentId: next,
      changeSummary: 'Đổi ví dụ 2.',
    });
  });

  it('tells the whole class once, also when confirms race', async () => {
    await Promise.all([confirm('Đổi ví dụ 2.'), confirm('Đổi ví dụ 2.')]);
    await confirm();
    expect(await told()).toEqual([...classmates].sort());
    const { json } = await loop.call(seed.student, 'GET', '/notifications');
    expect(json).toHaveLength(1);
    expect(json[0]).toMatchObject({
      kind: 'spec_updated',
      createdAt: expect.any(String),
      payload: { documentId: next, version: 3, changeSummary: 'Đổi ví dụ 2.' },
    });
  });

  it('tells everyone else when one write fails, and a second confirm tells the last one', async () => {
    const { collection, db } = loop.model(Notification);
    const failing = (validator: object) =>
      db.db.command({ collMod: collection.collectionName, validator });
    const unlucky = classmates[2];
    await failing({
      $expr: { $ne: [{ $toString: '$userId' }, unlucky] },
    });
    await confirm();
    expect(await told()).toEqual(
      classmates.filter((id) => id !== unlucky).sort(),
    );
    await failing({});
    await confirm();
    expect(await told()).toEqual([...classmates].sort());
  });

  it('holds the notices of a hidden assignment until a confirm after reopening', async () => {
    await setStatus('archived');
    await confirm('Đổi ví dụ 2.');
    expect(await told()).toEqual([]);
    await setStatus('open');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await chat([newId()]);
    await confirm();
    expect(await told()).toEqual([...classmates].sort());
    await chat([newId()]);
    await confirm();
    expect(await told()).toHaveLength(classmates.length);
  });

  it('tells everyone once when two requests reopen the assignment together', async () => {
    const patch = async (status: string) => {
      const r = await loop.call(
        seed.lecturer,
        'PATCH',
        `/assignments/${seed.assignmentA}`,
        { status },
      );
      expect(r.status).toBe(200);
    };
    await patch('archived');
    expect(
      String(
        (await loop.model(Assignment).findById(seed.assignmentA))
          .lastOpenSpecId,
      ),
    ).toBe(seed.specA);
    await confirm('Đổi ví dụ 2.');
    await Promise.all([patch('open'), patch('open')]);
    expect(await told()).toEqual([...classmates].sort());
    const [assignment, spec] = await Promise.all([
      loop.model(Assignment).findById(seed.assignmentA),
      loop.model(DocumentFile).findById(next),
    ]);
    expect(assignment.lastOpenSpecId).toBeNull();
    expect(spec.noticeDueSince).toBeNull();
  });

  it('withdraws a confirmed summary from the version and every notice', async () => {
    await confirm('Đổi ví dụ 2.');
    const r = await loop.call(
      seed.lecturer,
      'POST',
      `${specs()}/${next}/confirm`,
      { withdrawChangeSummary: true },
    );
    expect(r.status).toBe(200);
    const spec = await loop.model(DocumentFile).findById(next).lean();
    expect(spec.changeSummary).toEqual({
      text: 'Đổi ví dụ 2.',
      source: 'lecturer',
      status: 'draft',
    });
    const notices = await loop.model(Notification).find().lean();
    expect(notices).toHaveLength(classmates.length);
    for (const { payload } of notices) {
      expect(payload).toEqual({
        documentId: next,
        version: 3,
        changeSummary: null,
      });
    }
  });
});
