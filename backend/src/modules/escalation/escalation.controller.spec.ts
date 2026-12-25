import { Logger } from '@nestjs/common';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { FaqEntry } from 'src/model/schemas/faqEntry.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import { User } from 'src/model/schemas/user.schema';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  LecturerLoopSeed,
  seedEscalation,
  seedLecturerLoop,
} from '../../../test/helpers/lecturer-loop-app';
import { FaqController } from '../faq/faq.controller';
import { FaqService } from '../faq/faq.service';
import { NotificationController } from '../notification/notification.controller';
import { NotificationService } from '../notification/notification.service';
import { EscalationController } from './escalation.controller';
import { EscalationService } from './escalation.service';

const VIEW_KEYS = [
  'assignmentId',
  'assignmentTitle',
  'botAnswer',
  'botStatus',
  'createdAt',
  'faqEntryId',
  'id',
  'question',
  'reason',
  'resolutionNote',
  'resolvedAt',
  'status',
];

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

describe('Resolving escalations (HTTP)', () => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;
  let logged: unknown[][];

  beforeEach(async () => {
    logged = [];
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => void logged.push(args));
    }
    loop = await bootLecturerLoop({
      controllers: [
        EscalationController,
        FaqController,
        NotificationController,
      ],
      providers: [EscalationService, FaqService, NotificationService],
    });
    seed = await seedLecturerLoop(loop);
  });

  afterEach(async () => {
    await loop?.close();
    jest.restoreAllMocks();
  });

  const escalation = (id: string) =>
    loop.model(Escalation).docs.find((d: any) => d._id === id);
  const faqs = () => loop.model(FaqEntry).docs;
  const logText = () => JSON.stringify(logged);
  const list = (who = seed.lecturer, query = '') =>
    loop.call(who, 'GET', `/escalations${query}`);
  const resolve = (
    action: 'answer' | 'link' | 'close',
    id: string,
    body: object,
    who = seed.lecturer,
  ) => loop.call(who, 'POST', `/escalations/${id}/${action}`, body);
  const answer = (id: string, body: object = {}, who = seed.lecturer) =>
    resolve('answer', id, { answer: 'Có, trong vòng 3 ngày.', ...body }, who);
  const createFaq = async (
    who = seed.lecturer,
    assignmentId = seed.assignmentA,
  ): Promise<string> =>
    (
      await loop.call(who, 'POST', '/faq', {
        assignmentId,
        question: 'Q',
        answer: 'A',
      })
    ).json.id;
  const inbox = async () =>
    (await loop.call(seed.student, 'GET', '/notifications')).json;

  describe('permissions', () => {
    it.each(['outsider', 'student', 'demoted'] as const)(
      'gives 403 to %s on every route and changes nothing',
      async (name) => {
        const { id } = await seedEscalation(loop, seed);
        const faqEntryId = await createFaq();
        const who = seed[name];
        for (const r of [
          await list(who, `?assignmentId=${seed.assignmentA}`),
          await answer(id, {}, who),
          await resolve('link', id, { faqEntryId }, who),
          await resolve('close', id, { note: 'x' }, who),
        ]) {
          expect(r.status).toBe(403);
          expect(r.json).not.toHaveProperty('code');
        }
        expect(escalation(id).status).toBe('open');
        expect(faqs()).toHaveLength(1);
      },
    );

    it('lets an admin use every route', async () => {
      const ids = [];
      for (let i = 0; i < 3; i++)
        ids.push((await seedEscalation(loop, seed)).id);
      const query = `?assignmentId=${seed.assignmentA}`;
      expect((await list(seed.admin, query)).json).toHaveLength(3);
      const answered = await answer(ids[0], {}, seed.admin);
      expect(answered.status).toBe(201);
      const faqEntryId = answered.json.faq.id;
      expect(
        (await resolve('link', ids[1], { faqEntryId }, seed.admin)).status,
      ).toBe(200);
      expect(
        (await resolve('close', ids[2], { note: 'x' }, seed.admin)).status,
      ).toBe(200);
    });

    it('without assignmentId: own assignments for a lecturer, all for an admin, 403 for a student', async () => {
      const a = await seedEscalation(loop, seed);
      const b = await seedEscalation(loop, seed, {
        assignmentId: seed.assignmentB,
      });
      const idsOf = async (who: any) =>
        (await list(who)).json.map((e: any) => e.id).sort();
      expect(await idsOf(seed.lecturer)).toEqual([a.id]);
      expect(await idsOf(seed.outsider)).toEqual([b.id]);
      expect(await idsOf(seed.admin)).toEqual([a.id, b.id].sort());
      expect(
        await idsOf({ userId: newId(), role: seed.lecturer.role }),
      ).toEqual([]);
      expect((await list(seed.student)).status).toBe(403);
      expect((await list(null)).status).toBe(401);
    });
  });

  describe('list', () => {
    it('shows the question without who asked it', async () => {
      const { id, sessionId, messageId } = await seedEscalation(loop, seed);
      const r = await list();
      expect(r.json).toHaveLength(1);
      expect(Object.keys(r.json[0]).sort()).toEqual(VIEW_KEYS);
      expect(r.json[0]).toMatchObject({
        id,
        assignmentTitle: 'Bài A',
        question: 'Có được phúc khảo không?',
        botAnswer: 'Đề không quy định.',
        status: 'open',
        faqEntryId: null,
        resolutionNote: null,
        resolvedAt: null,
      });
      for (const secret of [sessionId, messageId, seed.student.userId]) {
        expect(r.text).not.toContain(secret);
      }
    });

    it('filters by status and rejects an unknown one', async () => {
      const { id } = await seedEscalation(loop, seed);
      await seedEscalation(loop, seed);
      await resolve('close', id, { note: 'x' });
      const closed = await list(seed.lecturer, '?status=closed');
      expect(closed.json.map((e: any) => e.id)).toEqual([id]);
      expect((await list(seed.lecturer, '?status=x')).status).toBe(400);
    });

    it('returns the 200 newest', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 205; i++) {
        const createdAt = new Date(Date.UTC(2026, 11, 11, 0, i));
        ids.push((await seedEscalation(loop, seed, { createdAt })).id);
      }
      expect((await list()).json.map((e: any) => e.id)).toEqual(
        ids.reverse().slice(0, 200),
      );
    });
  });

  describe('answer', () => {
    it('creates a FAQ entry, ingests it and notifies the asker', async () => {
      const { id, sessionId, messageId } = await seedEscalation(loop, seed);
      const r = await answer(id);
      expect(r.status).toBe(201);
      const [faq] = faqs();
      expect(r.json.escalation).toMatchObject({
        id,
        status: 'answered',
        faqEntryId: faq._id,
        resolvedAt: expect.any(String),
      });
      expect(Object.keys(r.json.escalation).sort()).toEqual(VIEW_KEYS);
      expect(r.json.faq).toMatchObject({
        id: faq._id,
        question: 'Có được phúc khảo không?',
        answer: 'Có, trong vòng 3 ngày.',
        appliesFromVersion: 2,
        sourceEscalationId: id,
      });
      expect(loop.aiCalls()).toEqual([`POST ${faq._id}`]);
      expect(await inbox()).toEqual([
        {
          id: expect.any(String),
          kind: 'escalation_resolved',
          assignmentId: seed.assignmentA,
          createdAt: expect.any(String),
          readAt: null,
          payload: {
            escalationId: id,
            messageId,
            sessionId,
            status: 'answered',
            faq: {
              id: faq._id,
              question: 'Có được phúc khảo không?',
              answer: 'Có, trong vòng 3 ngày.',
            },
            note: null,
          },
        },
      ]);
      expect(escalation(id).settledAt).toBeInstanceOf(Date);
      for (const text of ['phúc khảo', '3 ngày', seed.student.userId]) {
        expect(logText()).not.toContain(text);
      }
    });

    it('uses the edited question for the FAQ and keeps the original', async () => {
      const { id } = await seedEscalation(loop, seed);
      const r = await answer(id, { question: ' Phúc khảo thế nào? ' });
      expect(r.json.faq.question).toBe('Phúc khảo thế nào?');
      expect(r.json.escalation.question).toBe('Có được phúc khảo không?');
    });

    it('checks the original question for personal data when it is reused', async () => {
      const { id } = await seedEscalation(loop, seed, {
        question: 'Em MSSV 20201234 có được phúc khảo không?',
      });
      const refused = await answer(id);
      expect(refused.status).toBe(400);
      expect(refused.json).toEqual({
        ...err(400, 'personal_data_found'),
        kinds: ['student_id'],
      });
      expect(escalation(id).status).toBe('open');
      expect(faqs()).toHaveLength(0);
      expect((await answer(id, { question: 'Có phúc khảo?' })).status).toBe(
        201,
      );
    });

    it('asks again about a kind of personal data that was not acknowledged', async () => {
      const { id } = await seedEscalation(loop, seed);
      const text = 'Gửi về lienhe@example.com hoặc gọi 0912345678';
      const send = (acknowledgedKinds: string[]) =>
        answer(id, {
          answer: text,
          acknowledgePersonalData: true,
          acknowledgedKinds,
        });
      const refused = await send(['email']);
      expect(refused.status).toBe(400);
      expect(refused.json.kinds).toEqual(['email', 'phone']);
      expect(escalation(id).status).toBe('open');
      expect((await send(['email', 'phone'])).status).toBe(201);
    });

    it('stores the text as written once personal data is acknowledged', async () => {
      const { id } = await seedEscalation(loop, seed);
      const text = 'Gửi lienhe@example.com';
      expect((await answer(id, { answer: text })).status).toBe(400);
      const r = await answer(id, {
        answer: text,
        acknowledgePersonalData: true,
      });
      expect(r.status).toBe(201);
      expect(faqs()[0].answer).toBe(text);
    });

    it('requires LLM consent and valid input, leaving the escalation open', async () => {
      const { id } = await seedEscalation(loop, seed);
      expect((await answer(id, { answer: ' ' })).status).toBe(400);
      expect((await answer(id, { question: ' ' })).status).toBe(400);
      expect((await answer(id, { appliesFromVersion: 4 })).json.code).toBe(
        'invalid_applies_from_version',
      );
      loop
        .model(User)
        .docs.find((u: any) => u._id === seed.lecturer.userId).llmConsentAt =
        null;
      const r = await answer(id);
      expect(r.status).toBe(409);
      expect(r.json.code).toBe('llm_consent_required');
      expect(escalation(id).status).toBe('open');
      expect(faqs()).toHaveLength(0);
    });

    it('refuses a second resolution of any kind', async () => {
      const { id } = await seedEscalation(loop, seed);
      const { json } = await answer(id);
      for (const r of [
        await answer(id),
        await answer(id, {}, seed.colleague),
        await resolve('link', id, { faqEntryId: json.faq.id }),
        await resolve('close', id, { note: 'x' }),
      ]) {
        expect(r.status).toBe(409);
        expect(r.json).toEqual(err(409, 'escalation_not_open'));
      }
      expect(faqs()).toHaveLength(1);
      expect(await inbox()).toHaveLength(1);
    });

    it('gives 404 for unknown and malformed ids', async () => {
      for (const id of [newId(), 'abc']) {
        for (const r of [
          await answer(id),
          await resolve('link', id, { faqEntryId: newId() }),
          await resolve('close', id, { note: 'x' }),
        ]) {
          expect(r.status).toBe(404);
          expect(r.json).toEqual(err(404, 'escalation_not_found'));
        }
      }
    });

    it('keeps the answer when ai-api is down and sends the FAQ on the next list', async () => {
      const { id } = await seedEscalation(loop, seed);
      loop.ai.intercept = (_req, res) => {
        sendJson(res, 503, {});
        return true;
      };
      const r = await answer(id);
      expect(r.status).toBe(201);
      expect(r.json.faq.ingestStatus).toBe('queued');
      loop.ai.intercept = undefined;
      loop.clearAiCalls();
      await list();
      expect(loop.aiCalls()).toEqual([`POST ${r.json.faq.id}`]);
    });
  });

  it('a silent ai-api costs one timeout per read', async () => {
    await loop.close();
    loop = await bootLecturerLoop(
      {
        controllers: [EscalationController, FaqController],
        providers: [EscalationService, FaqService, NotificationService],
      },
      undefined,
      { requestTimeoutMs: 200 },
    );
    seed = await seedLecturerLoop(loop);
    const { id } = await seedEscalation(loop, seed);
    // Câu đã giành mà chưa gửi FAQ, cộng một mục đã rút chưa gỡ.
    const retired = await createFaq();
    const found = faqs().find((f: any) => f._id === retired);
    found.status = 'retired';
    Object.assign(escalation(id), {
      status: 'answered',
      answeredBy: seed.lecturer.userId,
      resolution: { question: 'Q', answer: 'A', appliesFromVersion: 1 },
    });
    loop.clearAiCalls();
    loop.ai.intercept = () => new Promise(() => undefined);
    const started = performance.now();
    expect((await list()).status).toBe(200);
    expect(performance.now() - started).toBeLessThan(500);
    expect(loop.aiCalls()).toHaveLength(1);
    expect(loop.aiCalls()[0]).toMatch(/^POST /);
  });

  describe('link', () => {
    it('links a published FAQ entry and notifies with its text', async () => {
      const { id } = await seedEscalation(loop, seed);
      const faqEntryId = await createFaq();
      loop.clearAiCalls();
      const r = await resolve('link', id, { faqEntryId });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ status: 'answered', faqEntryId });
      expect(faqs()).toHaveLength(1);
      expect(loop.aiCalls()).toEqual([]);
      expect((await inbox())[0].payload).toMatchObject({
        status: 'answered',
        faq: { id: faqEntryId, question: 'Q', answer: 'A' },
        note: null,
      });
    });

    it('refuses a retired entry and an entry of another assignment', async () => {
      const { id } = await seedEscalation(loop, seed);
      const retired = await createFaq();
      await loop.call(seed.lecturer, 'POST', `/faq/${retired}/retire`);
      const r = await resolve('link', id, { faqEntryId: retired });
      expect(r.status).toBe(409);
      expect(r.json).toEqual(err(409, 'faq_retired'));

      const foreign = await createFaq(seed.outsider, seed.assignmentB);
      for (const faqEntryId of [foreign, newId()]) {
        const missing = await resolve('link', id, { faqEntryId });
        expect(missing.status).toBe(404);
        expect(missing.json).toEqual(err(404, 'faq_not_found'));
      }
      expect((await resolve('link', id, { faqEntryId: 'abc' })).status).toBe(
        400,
      );
      expect(escalation(id).status).toBe('open');
    });
  });

  describe('close', () => {
    it('stores the note and sends it to the asker', async () => {
      const { id } = await seedEscalation(loop, seed);
      const r = await resolve('close', id, { note: ' Xem mục 4 của đề. ' });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({
        status: 'closed',
        resolutionNote: 'Xem mục 4 của đề.',
        faqEntryId: null,
      });
      expect((await inbox())[0].payload).toMatchObject({
        status: 'closed',
        faq: null,
        note: 'Xem mục 4 của đề.',
      });
    });

    it('validates the note', async () => {
      const { id } = await seedEscalation(loop, seed);
      for (const note of ['  ', 'a'.repeat(1001)]) {
        expect((await resolve('close', id, { note })).status).toBe(400);
      }
      expect(escalation(id).status).toBe('open');
    });
  });

  describe('notification', () => {
    it('resolves without a notification when the asker deleted the session', async () => {
      const { id } = await seedEscalation(loop, seed);
      loop.model(ChatSession).docs.splice(0);
      expect((await resolve('close', id, { note: 'x' })).status).toBe(200);
      expect(loop.model(Notification).docs).toHaveLength(0);
      expect(logText()).toContain('escalation_asker_missing');
      expect(escalation(id).settledAt).toBeInstanceOf(Date);
    });

    it.each(['answer', 'link', 'close'] as const)(
      '%s still succeeds when notifying fails, and the next list notifies once',
      async (action) => {
        const { id } = await seedEscalation(loop, seed);
        const body = {
          answer: { answer: 'Có.' },
          link: { faqEntryId: await createFaq() },
          close: { note: 'x' },
        }[action];
        jest
          .spyOn(loop.get(NotificationService), 'notify')
          .mockRejectedValueOnce(new Error('mongo down'));
        const r = await resolve(action, id, body);
        expect(r.status).toBe(action === 'answer' ? 201 : 200);
        expect(logText()).toContain('escalation_notify_failed');
        expect(await inbox()).toHaveLength(0);
        expect(escalation(id).settledAt).toBeUndefined();

        await list(seed.colleague);
        await list(seed.colleague);
        expect(await inbox()).toHaveLength(1);
        expect(escalation(id).settledAt).toBeInstanceOf(Date);
      },
    );

    it('lets the same lecturer repeat the same action while it is unsettled', async () => {
      const { id } = await seedEscalation(loop, seed);
      jest
        .spyOn(loop.get(NotificationService), 'notify')
        .mockRejectedValueOnce(new Error('mongo down'));
      await resolve('close', id, { note: 'Lần đầu' });
      expect((await answer(id)).status).toBe(409);
      expect(
        (await resolve('close', id, { note: 'x' }, seed.colleague)).status,
      ).toBe(409);
      const again = await resolve('close', id, { note: 'Lần hai' });
      expect(again.status).toBe(200);
      expect(again.json.resolutionNote).toBe('Lần đầu');
      expect(await inbox()).toHaveLength(1);
    });

    it('keeps the list readable when finishing one escalation fails', async () => {
      const { id } = await seedEscalation(loop, seed, {
        status: 'closed',
        answeredBy: seed.lecturer.userId,
        resolutionNote: 'x',
        resolvedAt: new Date(),
      });
      loop.model(Escalation).updateOne.mockImplementationOnce(() => {
        throw new Error('mongo down');
      });
      expect((await list()).json).toHaveLength(1);
      expect(logText()).toContain('escalation_resume_failed');
      await list();
      expect(escalation(id).settledAt).toBeInstanceOf(Date);
      expect(await inbox()).toHaveLength(1);
    });
  });
});
