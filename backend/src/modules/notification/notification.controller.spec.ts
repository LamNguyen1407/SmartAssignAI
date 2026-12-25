import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { AddressInfo } from 'net';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { Role } from 'src/model/schemas/user.schema';
import {
  authCookie,
  listenLocal,
  TEST_JWT_SECRET,
} from '../../../test/helpers/auth';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { NotificationController } from './notification.controller';
import { NotificationService, NotifyInput } from './notification.service';

describe('Notifications', () => {
  let app: INestApplication;
  let service: NotificationService;
  let notifications: any;

  const alice = { userId: newId(), role: Role.USER };
  const bob = { userId: newId(), role: Role.USER };
  const sessionId = newId();
  let sessions: any;

  const input = (extra: Partial<NotifyInput> = {}): NotifyInput => ({
    kind: 'spec_updated',
    assignmentId: newId(),
    subjectId: newId(),
    payload: { documentId: newId(), version: 2, changeSummary: null },
    ...extra,
  });

  beforeEach(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    notifications = fakeModel();
    sessions = fakeModel([
      { _id: sessionId, userId: alice.userId },
      { _id: newId(), userId: bob.userId },
    ]);
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
      controllers: [NotificationController],
      providers: [
        NotificationService,
        JwtStrategy,
        { provide: getModelToken(Notification.name), useValue: notifications },
        { provide: getModelToken(ChatSession.name), useValue: sessions },
      ],
    }).compile();
    service = moduleRef.get(NotificationService);
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe());
    await listenLocal(app);
  });

  afterEach(async () => {
    await app?.close();
  });

  const call = async (
    method: string,
    path: string,
    who: { userId: string; role: Role } | null = alice,
  ) => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: who ? { Cookie: authCookie(who) } : {},
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : null };
  };

  it('writes one notification per user, kind and subject', async () => {
    const once = input();
    await service.notify(alice.userId, once);
    await service.notify(alice.userId, { ...once, payload: { version: 9 } });
    expect(notifications.docs).toHaveLength(1);
    expect(notifications.docs[0].payload).toEqual(once.payload);
    await service.notify(alice.userId, input());
    expect(notifications.docs).toHaveLength(2);
  });

  it('treats a duplicate key from a racing upsert as already notified, other errors as errors', async () => {
    notifications.updateOne.mockReturnValueOnce({
      exec: () =>
        Promise.reject(Object.assign(new Error('E11000'), { code: 11000 })),
    });
    await expect(
      service.notify(alice.userId, input()),
    ).resolves.toBeUndefined();
    notifications.updateOne.mockReturnValueOnce({
      exec: () => Promise.reject(new Error('mongo down')),
    });
    await expect(service.notify(alice.userId, input())).rejects.toThrow(
      'mongo down',
    );
  });

  it('notifyMany skips repeated users and returns the number of people', async () => {
    const count = await service.notifyMany(
      [alice.userId, alice.userId, bob.userId],
      input(),
    );
    expect(count).toBe(2);
    expect(notifications.docs.map((d: any) => d.userId)).toEqual([
      alice.userId,
      bob.userId,
    ]);
  });

  it('notifyMany reaches everyone else when some writes fail, and reports only real failures', async () => {
    const carol = newId();
    sessions.docs.push({ _id: newId(), userId: carol });
    const everyone = [alice.userId, bob.userId, carol];
    const failNext = (error: Error) =>
      notifications.updateOne.mockReturnValueOnce({
        exec: () => Promise.reject(error),
      });
    const duplicate = Object.assign(new Error('E11000'), { code: 11000 });

    failNext(duplicate);
    await expect(service.notifyMany(everyone, input())).resolves.toBe(3);
    expect(notifications.docs).toHaveLength(2);

    // Lỗi trùng khoá đứng trước không được che lỗi thật đứng sau.
    failNext(duplicate);
    failNext(new Error('mongo down'));
    await expect(service.notifyMany(everyone, input())).rejects.toThrow();
    expect(notifications.docs.map((d: any) => d.userId)).toEqual([
      bob.userId,
      carol,
      carol,
    ]);
  });

  it('keeps no notice for an account that was erased meanwhile', async () => {
    const notice = input();
    await service.notify(bob.userId, input());
    sessions.docs.splice(1, 1);
    await service.notify(bob.userId, notice);
    await service.notifyMany([alice.userId, bob.userId], notice);
    // Thông báo cũ của người đã mất không thuộc lần ghi này.
    expect(notifications.docs.map((n: any) => [n.userId, n.subjectId])).toEqual(
      [
        [bob.userId, expect.any(String)],
        [alice.userId, notice.subjectId],
      ],
    );
  });

  it('finds the asker of a session, or null when it was deleted', async () => {
    expect(await service.resolveAskerUserId(sessionId)).toBe(alice.userId);
    expect(await service.resolveAskerUserId(newId())).toBeNull();
  });

  it('lists only my notifications in the contract shape', async () => {
    const mine = input();
    await service.notify(alice.userId, mine);
    await service.notify(bob.userId, input());
    const r = await call('GET', '/notifications');
    expect(r.status).toBe(200);
    expect(r.json).toEqual([
      {
        id: notifications.docs[0]._id,
        kind: 'spec_updated',
        assignmentId: mine.assignmentId,
        createdAt: notifications.docs[0].createdAt.toISOString(),
        readAt: null,
        payload: mine.payload,
      },
    ]);
  });

  it('returns the 50 newest, newest first', async () => {
    for (let i = 0; i < 60; i++) {
      await service.notify(alice.userId, input({ payload: { n: i } }));
      notifications.docs[i].createdAt = new Date(Date.UTC(2026, 11, 11, 8, i));
    }
    const { json } = await call('GET', '/notifications');
    expect(json.map((n: any) => n.payload.n)).toEqual(
      Array.from({ length: 50 }, (_, i) => 59 - i),
    );
  });

  it('filters read notifications only with unread=true, and rejects other values', async () => {
    await service.notify(alice.userId, input({ payload: { n: 1 } }));
    await service.notify(alice.userId, input({ payload: { n: 2 } }));
    await call('POST', `/notifications/${notifications.docs[0]._id}/read`);
    const unread = await call('GET', '/notifications?unread=true');
    expect(unread.json.map((n: any) => n.payload.n)).toEqual([2]);
    expect(
      (await call('GET', '/notifications?unread=false')).json,
    ).toHaveLength(2);
    expect((await call('GET', '/notifications?unread=1')).status).toBe(400);
  });

  it('marks as read once and keeps the first time', async () => {
    await service.notify(alice.userId, input());
    const [doc] = notifications.docs;
    const path = `/notifications/${doc._id}/read`;
    expect(await call('POST', path)).toEqual({ status: 204, json: null });
    const first = doc.readAt;
    expect(first).toBeInstanceOf(Date);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await call('POST', path)).status).toBe(204);
    expect(doc.readAt).toBe(first);
    expect((await call('GET', '/notifications')).json[0].readAt).toBe(
      first.toISOString(),
    );
  });

  it('gives 404 for the notification of another user and malformed ids', async () => {
    await service.notify(alice.userId, input());
    const [doc] = notifications.docs;
    for (const [id, who] of [
      [doc._id, bob],
      ['abc', alice],
      [newId(), alice],
    ] as const) {
      const r = await call('POST', `/notifications/${id}/read`, who);
      expect(r.status).toBe(404);
      expect(r.json.code).toBe('notification_not_found');
    }
    expect(doc.readAt).toBeUndefined();
  });

  it('requires a cookie', async () => {
    expect((await call('GET', '/notifications', null)).status).toBe(401);
    expect(
      (await call('POST', `/notifications/${newId()}/read`, null)).status,
    ).toBe(401);
  });
});
