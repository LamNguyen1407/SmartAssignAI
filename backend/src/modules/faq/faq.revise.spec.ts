import { Logger } from '@nestjs/common';
import { FaqEntry } from 'src/model/schemas/faqEntry.schema';
import { User } from 'src/model/schemas/user.schema';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  LecturerLoopSeed,
  seedLecturerLoop,
} from '../../../test/helpers/lecturer-loop-app';
import { NotificationService } from '../notification/notification.service';
import { FaqController } from './faq.controller';
import { FaqService } from './faq.service';

describe('Revising and retiring FAQ entries (HTTP)', () => {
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
      controllers: [FaqController],
      providers: [FaqService, NotificationService],
    });
    seed = await seedLecturerLoop(loop);
  });

  afterEach(async () => {
    await loop?.close();
    jest.restoreAllMocks();
  });

  const entry = (id: string) =>
    loop.model(FaqEntry).docs.find((d: any) => d._id === id);
  const content = (extra: object = {}) => ({
    question: 'Có được phúc khảo không?',
    answer: 'Có, trong vòng 5 ngày.',
    ...extra,
  });
  const create = async (): Promise<string> => {
    const r = await loop.call(seed.lecturer, 'POST', '/faq', {
      assignmentId: seed.assignmentA,
      ...content({ answer: 'Có, trong vòng 3 ngày.' }),
    });
    return r.json.id;
  };
  const revise = (id: string, extra: object = {}, who = seed.lecturer) =>
    loop.call(who, 'POST', `/faq/${id}/revise`, content(extra));
  const retire = (id: string, who = seed.lecturer) =>
    loop.call(who, 'POST', `/faq/${id}/retire`);
  const list = async () =>
    (
      await loop.call(
        seed.lecturer,
        'GET',
        `/faq?assignmentId=${seed.assignmentA}`,
      )
    ).json;
  // Mọi DELETE (hoặc chỉ của `ids`) trả 503.
  const failDeletes = (ids?: string[]) => {
    loop.ai.intercept = (req, res) => {
      const down =
        req.method === 'DELETE' &&
        (!ids || ids.includes(req.url.split('/').pop()));
      if (down) sendJson(res, 503, {});
      return down;
    };
  };

  it('removes the old entry from the store before ingesting the new one', async () => {
    const oldId = await create();
    loop.clearAiCalls();
    const r = await revise(oldId, { answer: '  Có, trong vòng 5 ngày. ' });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({
      seq: 2,
      ref: 'f2',
      answer: 'Có, trong vòng 5 ngày.',
      status: 'published',
      revisionOf: oldId,
      sourceEscalationId: null,
      removalPending: false,
    });
    expect(loop.aiCalls()).toEqual([`DELETE ${oldId}`, `POST ${r.json.id}`]);
    const old = await loop.call(seed.lecturer, 'GET', `/faq/${oldId}`);
    expect(old.json).toMatchObject({
      status: 'retired',
      removalPending: false,
      answer: 'Có, trong vòng 3 ngày.',
    });
    expect(entry(oldId)).toMatchObject({
      retiredBy: seed.lecturer.userId,
      replacedBy: r.json.id,
    });
  });

  it('checks the new content before touching the old entry', async () => {
    const id = await create();
    loop.clearAiCalls();
    for (const extra of [
      { appliesFromVersion: 4 },
      { appliesFromVersion: 0 },
      { answer: 'Gửi lienhe@example.com' },
      { answer: ' ' },
      { question: 'a'.repeat(2001) },
    ]) {
      expect((await revise(id, extra)).status).toBe(400);
    }
    loop
      .model(User)
      .docs.find((u: any) => u._id === seed.lecturer.userId).llmConsentAt =
      null;
    expect((await revise(id)).json.code).toBe('llm_consent_required');
    expect(loop.aiCalls()).toEqual([]);
    expect(entry(id).status).toBe('published');
    expect(loop.model(FaqEntry).docs).toHaveLength(1);
  });

  it('keeps the new entry out of the store until the old one is removed', async () => {
    const oldId = await create();
    failDeletes();
    const r = await revise(oldId);
    expect(r.status).toBe(201);
    expect(r.json.ingestStatus).toBe('queued');
    expect(loop.aiCalls()).not.toContain(`POST ${r.json.id}`);
    let old = (await list()).find((f: any) => f.id === oldId);
    expect(old).toMatchObject({ status: 'retired', removalPending: true });
    expect(loop.aiCalls()).not.toContain(`POST ${r.json.id}`);

    loop.ai.intercept = undefined;
    loop.clearAiCalls();
    old = (await list()).find((f: any) => f.id === oldId);
    expect(old.removalPending).toBe(false);
    expect(loop.aiCalls()).toEqual([`DELETE ${oldId}`, `POST ${r.json.id}`]);
    loop.clearAiCalls();
    await list();
    expect(loop.aiCalls()).toEqual([]);
  });

  it('retries the removal on every retire until it succeeds, then stays quiet', async () => {
    const id = await create();
    failDeletes();
    const first = await retire(id);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({
      status: 'retired',
      removalPending: true,
    });
    const log = JSON.stringify(logged);
    expect(log).toContain('faq_removal_deferred');
    expect(log).toContain('test-req-0001');

    loop.ai.intercept = undefined;
    loop.clearAiCalls();
    expect((await retire(id)).json.removalPending).toBe(false);
    expect(loop.aiCalls()).toEqual([`DELETE ${id}`]);
    loop.clearAiCalls();
    expect((await retire(id)).status).toBe(200);
    expect(loop.aiCalls()).toEqual([]);
  });

  it('refuses to revise an entry that was retired or already revised', async () => {
    const retired = await create();
    await retire(retired);
    const revised = await create();
    await revise(revised);
    for (const id of [retired, revised]) {
      const r = await revise(id, { answer: 'Khác' });
      expect(r.status).toBe(409);
      expect(r.json.code).toBe('faq_retired');
    }
    expect(loop.model(FaqEntry).docs).toHaveLength(3);
  });

  it('returns the stored revision to the same lecturer while it is unfinished, 409 to others', async () => {
    const oldId = await create();
    failDeletes();
    const first = await revise(oldId);
    expect((await revise(oldId, {}, seed.colleague)).status).toBe(409);
    loop.ai.intercept = undefined;
    const again = await revise(oldId, { answer: 'Nội dung khác' });
    expect(again.status).toBe(201);
    expect(again.json).toMatchObject({
      id: first.json.id,
      answer: 'Có, trong vòng 5 ngày.',
    });
    expect(loop.aiCalls().slice(-2)).toEqual([
      `DELETE ${oldId}`,
      `POST ${first.json.id}`,
    ]);
  });

  it('A to B to C: C waits for the removal of A, B is never sent again', async () => {
    const a = await create();
    failDeletes([a]);
    const b = (await revise(a)).json.id;
    const c = (await revise(b)).json.id;
    expect(entry(b).removedAt).toBeDefined();
    await list();
    expect(loop.ingestions().map((j) => j.documentId)).toEqual([a]);

    loop.ai.intercept = undefined;
    await list();
    await list();
    expect(loop.ingestions().map((j) => j.documentId)).toEqual([a, c]);
  });

  it('an unrelated failed removal does not block a revision', async () => {
    const [stuck, other] = [await create(), await create()];
    failDeletes([stuck]);
    await retire(stuck);
    loop.clearAiCalls();
    const r = await revise(other);
    expect(loop.aiCalls()).toEqual([`DELETE ${other}`, `POST ${r.json.id}`]);
  });

  it('a revision waits for its own ancestor', async () => {
    const [stuck, other] = [await create(), await create()];
    failDeletes([stuck, other]);
    const mine = (await revise(stuck)).json.id;
    await retire(other);
    failDeletes([other]);
    loop.clearAiCalls();
    await list();
    expect(loop.aiCalls()).toEqual(
      expect.arrayContaining([`DELETE ${stuck}`, `POST ${mine}`]),
    );
  });

  it('keeps the list readable when settling one entry fails', async () => {
    const id = await create();
    failDeletes();
    await retire(id);
    loop.ai.intercept = undefined;
    loop.model(FaqEntry).updateOne.mockImplementationOnce(() => {
      throw new Error('mongo down');
    });
    expect(await list()).toHaveLength(1);
    expect(JSON.stringify(logged)).toContain('faq_settle_failed');
    expect((await list())[0].removalPending).toBe(false);
  });

  describe('permissions', () => {
    it.each(['outsider', 'student', 'demoted'] as const)(
      'gives 403 to %s and keeps the entry published',
      async (name) => {
        const id = await create();
        for (const r of [
          await revise(id, {}, seed[name]),
          await retire(id, seed[name]),
        ]) {
          expect(r.status).toBe(403);
        }
        expect(entry(id).status).toBe('published');
      },
    );

    it('lets a colleague and an admin revise and retire', async () => {
      const next = await revise(await create(), {}, seed.colleague);
      expect(next.status).toBe(201);
      expect((await retire(next.json.id, seed.admin)).status).toBe(200);
    });

    it('gives 404 for unknown and malformed ids', async () => {
      for (const id of [newId(), 'abc']) {
        for (const r of [await revise(id), await retire(id)]) {
          expect(r.status).toBe(404);
          expect(r.json.code).toBe('faq_not_found');
        }
      }
    });
  });
});
