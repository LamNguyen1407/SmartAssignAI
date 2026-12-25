import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { FaqEntry } from 'src/model/schemas/faqEntry.schema';
import { User } from 'src/model/schemas/user.schema';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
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

const err = (statusCode: number, code: string) => ({
  statusCode,
  code,
  message: expect.any(String),
});

const shapeOf = (value: unknown): unknown => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as object).map(([k, v]) => [k, shapeOf(v)]),
    );
  }
  return typeof value;
};

describe('FAQ entries (HTTP)', () => {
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

  const entries = () => loop.model(FaqEntry).docs;
  const body = (extra: object = {}) => ({
    assignmentId: seed.assignmentA,
    question: 'Có được phúc khảo không?',
    answer: 'Có, trong vòng 3 ngày.',
    ...extra,
  });
  const create = (extra: object = {}, who = seed.lecturer) =>
    loop.call(who, 'POST', '/faq', body(extra));
  const list = (who = seed.lecturer, extra = '') =>
    loop.call(who, 'GET', `/faq?assignmentId=${seed.assignmentA}${extra}`);

  describe('create', () => {
    it('numbers entries per assignment, applies them from the current version and ingests them', async () => {
      const first = await create({ question: '  Có được phúc khảo không? ' });
      expect(first.status).toBe(201);
      expect(first.json).toEqual({
        id: entries()[0]._id,
        assignmentId: seed.assignmentA,
        seq: 1,
        ref: 'f1',
        question: 'Có được phúc khảo không?',
        answer: 'Có, trong vòng 3 ngày.',
        appliesFromVersion: 2,
        status: 'published',
        ingestStatus: 'queued',
        ingestError: null,
        revisionOf: null,
        sourceEscalationId: null,
        removalPending: false,
        createdAt: entries()[0].createdAt.toISOString(),
        updatedAt: entries()[0].updatedAt.toISOString(),
      });
      const second = await create({ appliesFromVersion: 1 });
      expect(second.json).toMatchObject({
        seq: 2,
        ref: 'f2',
        appliesFromVersion: 1,
      });

      const [job] = loop.ingestions();
      expect(shapeOf(job)).toEqual(
        shapeOf(readContractJson('ai-contract/faq-ingestion-request.json')),
      );
      expect(job).toEqual({
        kind: 'faq',
        documentId: first.json.id,
        assignmentId: seed.assignmentA,
        courseId: seed.courseId,
        version: 2,
        faq: {
          seq: 1,
          question: 'Có được phúc khảo không?',
          answer: 'Có, trong vòng 3 ngày.',
        },
        context: { courseName: 'Môn A', assignmentTitle: 'Bài A' },
      });
      expect(entries()[0]).toMatchObject({
        authorId: seed.lecturer.userId,
        ingestJobId: loop.ai.jobIdOf(first.json.id),
      });
    });

    it('lets an admin create an entry', async () => {
      expect((await create({}, seed.admin)).status).toBe(201);
    });

    it('truncates long names in the job context by code point', async () => {
      loop.model(Assignment).docs[0].title = '😀'.repeat(201);
      await create();
      expect(loop.ingestions()[0].context.assignmentTitle).toBe(
        '😀'.repeat(200),
      );
    });

    it('refuses an assignment without a confirmed spec', async () => {
      loop.model(Assignment).docs[0].currentSpecId = null;
      const r = await create();
      expect(r.status).toBe(409);
      expect(r.json).toEqual(err(409, 'spec_not_confirmed'));
      expect(entries()).toHaveLength(0);
    });

    it('checks appliesFromVersion against the versions of the assignment', async () => {
      expect((await create({ appliesFromVersion: 0 })).status).toBe(400);
      const r = await create({ appliesFromVersion: 4 });
      expect(r.status).toBe(400);
      expect(r.json).toEqual(err(400, 'invalid_applies_from_version'));
      expect(entries()).toHaveLength(0);
      expect((await create({ appliesFromVersion: 3 })).status).toBe(201);
    });

    it('checks lengths in code points after trim', async () => {
      expect((await create({ question: 'a'.repeat(2001) })).status).toBe(400);
      expect((await create({ question: '   ' })).status).toBe(400);
      expect((await create({ answer: 'a'.repeat(8001) })).status).toBe(400);
      expect(entries()).toHaveLength(0);
      expect((await create({ question: '😀'.repeat(2000) })).status).toBe(201);
    });

    it('requires LLM consent', async () => {
      loop
        .model(User)
        .docs.find((u: any) => u._id === seed.lecturer.userId).llmConsentAt =
        null;
      const r = await create();
      expect(r.status).toBe(409);
      expect(r.json).toEqual(err(409, 'llm_consent_required'));
      expect(entries()).toHaveLength(0);
    });

    it('names the kinds of personal data and stores nothing until acknowledged', async () => {
      const answer = 'Gửi về lienhe@example.com';
      const refused = await create({ answer });
      expect(refused.status).toBe(400);
      expect(refused.json).toEqual({
        ...err(400, 'personal_data_found'),
        kinds: ['email'],
      });
      expect(refused.text).not.toContain('lienhe');
      expect(entries()).toHaveLength(0);
      expect(
        (
          await create({ question: 'MSSV 20201234?', answer })
        ).json.kinds.sort(),
      ).toEqual(['email', 'student_id']);
      expect(
        (await create({ answer, acknowledgePersonalData: false })).status,
      ).toBe(400);

      const accepted = await create({ answer, acknowledgePersonalData: true });
      expect(accepted.status).toBe(201);
      expect(entries()[0].answer).toBe(answer);
      expect(loop.ingestions()[0].faq.answer).toBe(answer);
    });

    describe('clientKey', () => {
      it('repeating a create with the same key returns the first entry', async () => {
        const clientKey = randomUUID();
        const first = await create({ clientKey });
        expect(first.status).toBe(201);
        expect(first.json).not.toHaveProperty('clientKey');
        // Lần đầu thắng, kể cả khi lần gửi lại đã sửa chữ hay đề không còn hiện hành.
        loop.model(Assignment).docs[0].currentSpecId = null;
        const again = await create({
          clientKey,
          answer: 'Gửi về lienhe@example.com',
        });
        expect(again.status).toBe(201);
        expect(again.json).toEqual(first.json);
        expect(entries()).toHaveLength(1);
        expect(loop.ingestions()).toHaveLength(1);
      });

      it('returns the first entry as it is now, also when it was retired', async () => {
        const clientKey = randomUUID();
        const { json } = await create({ clientKey });
        await loop.call(seed.colleague, 'POST', `/faq/${json.id}/retire`);
        expect((await create({ clientKey })).json).toMatchObject({
          id: json.id,
          status: 'retired',
        });
        expect(entries()).toHaveLength(1);
      });

      it('a refused create does not use up the key', async () => {
        const clientKey = randomUUID();
        const answer = 'Gửi về lienhe@example.com';
        expect((await create({ clientKey, answer })).status).toBe(400);
        const r = await create({
          clientKey,
          answer,
          acknowledgePersonalData: true,
        });
        expect(r.status).toBe(201);
        expect(r.json.answer).toBe(answer);
      });

      it('the same key in another assignment is separate', async () => {
        const clientKey = randomUUID();
        const a = await create({ clientKey });
        const inB = { clientKey, assignmentId: seed.assignmentB };
        expect((await create(inB)).status).toBe(403);
        const b = await create(inB, seed.outsider);
        expect(b.status).toBe(201);
        expect(b.json).toMatchObject({ assignmentId: seed.assignmentB });
        expect(b.json.id).not.toBe(a.json.id);
      });

      it('creates one entry per request without a key', async () => {
        for (const clientKey of [undefined, undefined, null, null]) {
          expect((await create({ clientKey })).status).toBe(201);
        }
        expect(entries()).toHaveLength(4);
      });

      it('must be a UUID', async () => {
        expect((await create({ clientKey: 'abc' })).status).toBe(400);
        expect(entries()).toHaveLength(0);
      });
    });

    describe('acknowledgedKinds', () => {
      const answer = 'Gửi về lienhe@example.com hoặc gọi 0912345678';
      const acknowledged = (acknowledgedKinds: unknown, extra: object = {}) =>
        create({
          answer,
          acknowledgePersonalData: true,
          acknowledgedKinds,
          ...extra,
        });

      it('acknowledging email does not cover a phone number', async () => {
        for (const kinds of [['email'], []]) {
          const refused = await acknowledged(kinds);
          expect(refused.status).toBe(400);
          expect(refused.json).toEqual({
            ...err(400, 'personal_data_found'),
            kinds: ['email', 'phone'],
          });
        }
        expect(entries()).toHaveLength(0);
        // Loại thừa không sao: chữ đã sửa bớt so với lần hỏi trước.
        const accepted = await acknowledged(['phone', 'email', 'student_id']);
        expect(accepted.status).toBe(201);
      });

      it('old acknowledgement still works', async () => {
        for (const kinds of [undefined, null]) {
          expect((await acknowledged(kinds)).status).toBe(201);
        }
      });

      it('does not replace the acknowledgement itself', async () => {
        const r = await acknowledged(['email', 'phone'], {
          acknowledgePersonalData: undefined,
        });
        expect(r.json).toMatchObject({ code: 'personal_data_found' });
      });

      it('an unknown kind is rejected', async () => {
        for (const kinds of [['email', 'phone', 'address'], 'email', [null]]) {
          const r = await acknowledged(kinds);
          expect(r.status).toBe(400);
          expect(r.json).not.toHaveProperty('code');
        }
        expect(entries()).toHaveLength(0);
      });

      it('applies to a revision', async () => {
        const { json } = await create();
        const revise = (acknowledgedKinds: string[]) =>
          loop.call(seed.lecturer, 'POST', `/faq/${json.id}/revise`, {
            question: 'Có được phúc khảo không?',
            answer,
            acknowledgePersonalData: true,
            acknowledgedKinds,
          });
        expect((await revise(['email'])).json).toMatchObject({
          code: 'personal_data_found',
          kinds: ['email', 'phone'],
        });
        expect(entries()[0].status).toBe('published');
        expect((await revise(['email', 'phone'])).status).toBe(201);
      });
    });
  });

  describe('permissions', () => {
    it.each(['outsider', 'student', 'demoted'] as const)(
      'gives 403 to %s on every route',
      async (name) => {
        const { json } = await create();
        const who = seed[name];
        for (const r of [
          await list(who),
          await create({}, who),
          await loop.call(who, 'GET', `/faq/${json.id}`),
        ]) {
          expect(r.status).toBe(403);
          expect(r.json).not.toHaveProperty('code');
        }
        expect(entries()).toHaveLength(1);
      },
    );

    it('requires a cookie', async () => {
      expect((await loop.call(null, 'GET', '/faq')).status).toBe(401);
      expect((await loop.call(null, 'POST', '/faq', body())).status).toBe(401);
    });

    it('lets an admin list and read', async () => {
      const { json } = await create();
      expect((await list(seed.admin)).json).toHaveLength(1);
      const r = await loop.call(seed.admin, 'GET', `/faq/${json.id}`);
      expect(r.json.id).toBe(json.id);
    });
  });

  describe('read', () => {
    it('lists the entries of one assignment and filters by status', async () => {
      await create();
      await create();
      await create({ assignmentId: seed.assignmentB }, seed.outsider);
      entries()[0].status = 'retired';
      expect((await list()).json.map((f: any) => f.seq)).toEqual([2, 1]);
      const published = await list(seed.lecturer, '&status=published');
      expect(published.json.map((f: any) => f.seq)).toEqual([2]);
      expect((await list(seed.lecturer, '&status=x')).status).toBe(400);
      expect((await loop.call(seed.lecturer, 'GET', '/faq')).status).toBe(400);
    });

    it('gives 404 faq_not_found for unknown and malformed ids', async () => {
      for (const id of [newId(), 'abc']) {
        const r = await loop.call(seed.lecturer, 'GET', `/faq/${id}`);
        expect(r.status).toBe(404);
        expect(r.json).toEqual(err(404, 'faq_not_found'));
      }
    });
  });

  describe('ingestion status', () => {
    const jobFor = (faqId: string, extra: object) => ({
      ...readContractJson('ai-contract/job-succeeded-faq.json'),
      jobId: loop.ai.jobIdOf(faqId),
      documentId: faqId,
      ...extra,
    });

    it('keeps the entry queued while ai-api is down and sends it on the next read', async () => {
      loop.ai.intercept = (_req, res) => {
        sendJson(res, 503, {});
        return true;
      };
      const created = await create();
      expect(created.status).toBe(201);
      expect(created.json.ingestStatus).toBe('queued');
      expect((await list()).status).toBe(200);
      const log = JSON.stringify(logged);
      expect(log).toContain('faq_ingest_deferred');
      expect(log).not.toContain('phúc khảo');

      loop.ai.intercept = undefined;
      loop.clearAiCalls();
      await list();
      await list();
      expect(loop.aiCalls()).toEqual([`POST ${created.json.id}`]);
    });

    it('marks the entry failed when ai-api rejects it, and does not send it again', async () => {
      loop.ai.intercept = (_req, res) => {
        sendJson(res, 422, { code: 'invalid_request', message: 'x' });
        return true;
      };
      const created = await create();
      expect(created.status).toBe(201);
      expect(created.json).toMatchObject({
        ingestStatus: 'failed',
        ingestError: { code: 'internal_error', message: expect.any(String) },
      });
      loop.ai.intercept = undefined;
      loop.clearAiCalls();
      await list();
      await list();
      expect(loop.aiCalls()).toEqual([]);
    });

    it('maps job states to the entry', async () => {
      const { json } = await create();
      const read = async () =>
        (await loop.call(seed.lecturer, 'GET', `/faq/${json.id}`)).json;
      const jobId = loop.ai.jobIdOf(json.id);

      loop.ai.jobs.set(
        jobId,
        jobFor(json.id, { status: 'running', result: null }),
      );
      expect((await read()).ingestStatus).toBe('running');
      loop.ai.jobs.set(jobId, jobFor(json.id, {}));
      expect(await read()).toMatchObject({
        ingestStatus: 'ready',
        ingestError: null,
      });
    });

    it('stores the error of a failed job', async () => {
      const { json } = await create();
      loop.ai.jobs.set(
        loop.ai.jobIdOf(json.id),
        jobFor(json.id, {
          status: 'failed',
          result: null,
          error: { code: 'provider_unavailable', message: 'lỗi' },
        }),
      );
      expect((await list()).json[0]).toMatchObject({
        ingestStatus: 'failed',
        ingestError: { code: 'provider_unavailable', message: 'lỗi' },
      });
    });

    it('a retired entry stops showing queued', async () => {
      const { json } = await create();
      loop.ai.jobs.set(loop.ai.jobIdOf(json.id), jobFor(json.id, {}));
      await loop.call(seed.lecturer, 'POST', `/faq/${json.id}/retire`);
      expect((await list()).json[0]).toMatchObject({
        status: 'retired',
        ingestStatus: 'ready',
      });
    });

    it('a silent ai-api costs one timeout per read', async () => {
      await loop.close();
      loop = await bootLecturerLoop(
        {
          controllers: [FaqController],
          providers: [FaqService, NotificationService],
        },
        undefined,
        { requestTimeoutMs: 200 },
      );
      seed = await seedLecturerLoop(loop);
      // Mỗi pha của `sync` có việc: gỡ mục đã rút, gửi mục chờ, hỏi job.
      for (let i = 0; i < 3; i++) await create();
      const [retired, waiting] = entries();
      Object.assign(retired, { status: 'retired' });
      delete waiting.ingestJobId;
      loop.clearAiCalls();
      loop.ai.intercept = () => new Promise(() => undefined);
      const started = performance.now();
      expect((await list()).json).toHaveLength(3);
      expect(performance.now() - started).toBeLessThan(500);
      expect(loop.aiCalls()).toEqual([`DELETE ${retired._id}`]);
    });

    it('does not ask for jobs when ai-api is silent while sending', async () => {
      await loop.close();
      loop = await bootLecturerLoop(
        {
          controllers: [FaqController],
          providers: [FaqService, NotificationService],
        },
        undefined,
        { requestTimeoutMs: 200 },
      );
      seed = await seedLecturerLoop(loop);
      await create();
      await create();
      delete entries()[0].ingestJobId;
      const urls: string[] = [];
      loop.ai.intercept = (req) => {
        urls.push(req.url);
        return new Promise(() => undefined);
      };
      expect((await list()).json).toHaveLength(2);
      expect(urls).toEqual(['/v1/ingestions']);
    });

    it('an ai-api error on one entry does not hold back the others', async () => {
      const [a, b] = [(await create()).json.id, (await create()).json.id];
      loop.ai.intercept = (req, res) => {
        const down = req.method === 'DELETE';
        if (down) sendJson(res, 500, {});
        return down;
      };
      await loop.call(seed.lecturer, 'POST', `/faq/${a}/retire`);
      loop.ai.jobs.set(loop.ai.jobIdOf(b), jobFor(b, {}));
      expect((await list()).json[0]).toMatchObject({
        id: b,
        ingestStatus: 'ready',
      });
    });
  });
});
