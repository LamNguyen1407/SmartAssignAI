import { Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { FaqEntry } from 'src/model/schemas/faqEntry.schema';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { authCookie } from '../../../test/helpers/auth';
import {
  bootLecturerLoop,
  crashOnce,
  crashOnSet,
  LecturerLoop,
  LecturerLoopSeed,
  seedLecturerLoop,
} from '../../../test/helpers/lecturer-loop-app';
import { newId } from '../../../test/helpers/fake-model';
import { describeMongo } from '../../../test/helpers/mongo-test';
import { AiClientService } from '../ai/ai-client.service';
import { NotificationService } from '../notification/notification.service';
import { FaqController } from './faq.controller';
import { FaqService } from './faq.service';

describeMongo('FAQ revisions under races and crashes (MongoDB)', (uri) => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;

  beforeAll(async () => {
    loop = await bootLecturerLoop(
      {
        controllers: [FaqController],
        providers: [FaqService, NotificationService],
      },
      uri,
    );
    seed = await seedLecturerLoop(loop);
  });

  afterAll(async () => {
    await loop?.close();
  });

  beforeEach(async () => {
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    await loop.model(FaqEntry).deleteMany({});
    loop.ai.intercept = undefined;
    loop.clearAiCalls();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const NEW_ANSWER = 'Có, trong vòng 5 ngày.';
  const create = async (): Promise<string> => {
    const r = await loop.call(seed.lecturer, 'POST', '/faq', {
      assignmentId: seed.assignmentA,
      question: 'Có được phúc khảo không?',
      answer: 'Có, trong vòng 3 ngày.',
    });
    expect(r.status).toBe(201);
    return r.json.id;
  };
  const revise = (id: string, who = seed.lecturer, answer = NEW_ANSWER) =>
    loop.call(who, 'POST', `/faq/${id}/revise`, {
      question: 'Có được phúc khảo không?',
      answer,
    });
  const retire = (id: string, who = seed.colleague) =>
    loop.call(who, 'POST', `/faq/${id}/retire`);
  const list = () =>
    loop.call(seed.colleague, 'GET', `/faq?assignmentId=${seed.assignmentA}`);
  const published = () =>
    loop.model(FaqEntry).find({ status: 'published' }).exec();

  it('two lecturers revising at once: one 201, one 409, one published entry', async () => {
    for (let round = 0; round < 5; round++) {
      await loop.model(FaqEntry).deleteMany({});
      const id = await create();
      const results = await Promise.all([
        revise(id, seed.lecturer, 'Của người thứ nhất'),
        revise(id, seed.colleague, 'Của người thứ hai'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const winner = results.find((r) => r.status === 201).json;
      const now = await published();
      expect(now.map((e: any) => String(e._id))).toEqual([winner.id]);
      expect(now[0].answer).toBe(winner.answer);
    }
  });

  it('revise racing retire: never two published entries, and none when retire wins', async () => {
    for (let round = 0; round < 8; round++) {
      await loop.model(FaqEntry).deleteMany({});
      const id = await create();
      const [revised, retired] = await Promise.all([revise(id), retire(id)]);
      expect(retired.status).toBe(200);
      expect(retired.json.status).toBe('retired');
      const now = await published();
      if (revised.status === 201) {
        expect(now.map((e: any) => String(e._id))).toEqual([revised.json.id]);
      } else {
        expect(revised.status).toBe(409);
        expect(await loop.model(FaqEntry).countDocuments({})).toBe(1);
        expect(now).toHaveLength(0);
      }
    }
  });

  it('ensureEntry with one origin creates one entry when called in parallel', async () => {
    const service = loop.get(FaqService);
    const assignment = await loop.model(Assignment).findById(seed.assignmentA);
    const content = { question: 'q', answer: 'a', appliesFromVersion: 1 };
    for (const origin of [
      { sourceEscalationId: newId() },
      { revisionOf: newId() },
    ]) {
      const entries = await Promise.all(
        Array.from({ length: 5 }, () =>
          service.ensureEntry(
            assignment,
            content,
            seed.lecturer.userId,
            origin,
          ),
        ),
      );
      expect(new Set(entries.map((e) => String(e._id))).size).toBe(1);
      expect(await loop.model(FaqEntry).countDocuments(origin)).toBe(1);
    }
  });

  describe('creating with a client key', () => {
    const send = (clientKey?: string | null, assignmentId = seed.assignmentA) =>
      loop.call(
        assignmentId === seed.assignmentA ? seed.lecturer : seed.outsider,
        'POST',
        '/faq',
        {
          assignmentId,
          question: 'Có được phúc khảo không?',
          answer: 'Có, trong vòng 3 ngày.',
          clientKey,
        },
      );
    const count = () => loop.model(FaqEntry).countDocuments({});

    it('identical requests at the same time create one entry', async () => {
      for (let round = 0; round < 5; round++) {
        await loop.model(FaqEntry).deleteMany({});
        loop.clearAiCalls();
        const clientKey = randomUUID();
        const results = await Promise.all(
          Array.from({ length: 5 }, () => send(clientKey)),
        );
        expect(results.map((r) => r.status)).toEqual(Array(5).fill(201));
        const [id, ...others] = new Set(results.map((r) => r.json.id));
        expect(others).toEqual([]);
        expect(await count()).toBe(1);
        expect(new Set(loop.aiCalls())).toEqual(new Set([`POST ${id}`]));
      }
    });

    it('two requests that both passed the lookup create one entry', async () => {
      const service = loop.get(FaqService);
      const ensureEntry = service.ensureEntry.bind(service);
      let arrived = 0;
      let open: () => void;
      const both = new Promise<void>((resolve) => (open = resolve));
      jest.spyOn(service, 'ensureEntry').mockImplementation(async (...args) => {
        if (++arrived === 2) open();
        await both;
        return ensureEntry(...args);
      });
      const clientKey = randomUUID();
      const [a, b] = await Promise.all([send(clientKey), send(clientKey)]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.json.id).toBe(b.json.id);
      expect(await count()).toBe(1);
    });

    it.each<[string, () => () => boolean]>([
      [
        'sending the job',
        () => crashOnce(loop.get(AiClientService), 'createIngestion'),
      ],
      [
        'recording the job',
        () => crashOnSet(loop.model(FaqEntry), 'ingestJobId'),
      ],
    ])('a repeat after dying before %s finishes the first', async (_, arm) => {
      const clientKey = randomUUID();
      const crashed = arm();
      expect((await send(clientKey)).status).toBe(500);
      expect(crashed()).toBe(true);
      const again = await send(clientKey);
      expect(again.status).toBe(201);
      const [entry, ...rest] = await loop.model(FaqEntry).find({});
      expect(rest).toHaveLength(0);
      expect(String(entry._id)).toBe(again.json.id);
      expect(entry.ingestJobId).toBe(loop.ai.jobIdOf(again.json.id));
    });

    it('a repeat after a lost answer returns the stored entry', async () => {
      const clientKey = randomUUID();
      // Trình duyệt bỏ cuộc trong lúc máy chủ còn chờ ai-api.
      const { port } = loop.app.getHttpServer().address();
      let release: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const gone = new AbortController();
      loop.ai.intercept = async () => {
        gone.abort();
        await released;
        return false;
      };
      await expect(
        fetch(`http://127.0.0.1:${port}/faq`, {
          method: 'POST',
          signal: gone.signal,
          headers: {
            Cookie: authCookie(seed.lecturer),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            assignmentId: seed.assignmentA,
            question: 'Có được phúc khảo không?',
            answer: 'Có, trong vòng 3 ngày.',
            clientKey,
          }),
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      loop.ai.intercept = undefined;
      const again = send(clientKey);
      release();
      expect((await again).status).toBe(201);
      const stored = await loop.model(FaqEntry).find({});
      expect(stored.map((e: any) => String(e._id))).toEqual([
        (await again).json.id,
      ]);
    });

    it('keys are per assignment, and entries without a key never collide', async () => {
      const clientKey = randomUUID();
      const results = [
        await send(clientKey),
        await send(clientKey, seed.assignmentB),
        await send(),
        await send(),
        await send(null),
        await send(null),
      ];
      expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
      expect(await count()).toBe(6);
    });
  });

  describe('a process that dies between two steps of revise', () => {
    const faq = () => loop.model(FaqEntry);
    const ai = () => loop.get(AiClientService);
    const points: [string, () => () => boolean][] = [
      ['removing the old entry', () => crashOnce(ai(), 'deleteDocument')],
      ['recording the removal', () => crashOnSet(faq(), 'removedAt')],
      ['creating the new entry', () => crashOnce(faq(), 'create')],
      ['linking the new entry', () => crashOnSet(faq(), 'replacedBy')],
      ['sending the job', () => crashOnce(ai(), 'createIngestion')],
      ['recording the job', () => crashOnSet(faq(), 'ingestJobId')],
    ];
    const recoveries: [string, (id: string) => Promise<{ status: number }>][] =
      [
        ['the same lecturer revises again', (id) => revise(id)],
        ['someone only reads the list', () => list()],
      ];

    describe.each(points)('before %s', (_point, arm) => {
      it.each(recoveries)('recovers when %s', async (_name, recover) => {
        const oldId = await create();
        loop.clearAiCalls();
        const crashed = arm();
        expect((await revise(oldId)).status).toBe(500);
        expect(crashed()).toBe(true);
        expect((await published()).length).toBeLessThanOrEqual(1);
        expect((await faq().findById(oldId)).status).toBe('retired');

        expect((await recover(oldId)).status).toBeLessThan(300);
        const [current, ...rest] = await published();
        expect(rest).toHaveLength(0);
        expect(current.answer).toBe(NEW_ANSWER);
        expect(current.ingestJobId).toBeDefined();
        expect(String(current.revisionOf)).toBe(oldId);
        const old = await faq().findById(oldId);
        expect(old.removedAt).toBeDefined();
        expect(String(old.replacedBy)).toBe(String(current._id));

        // Chỉ mục mới được nạp, và chỉ sau khi mục cũ đã được gỡ.
        const calls = loop.aiCalls();
        const post = `POST ${current._id}`;
        expect(new Set(calls)).toEqual(new Set([`DELETE ${oldId}`, post]));
        expect(calls.indexOf(`DELETE ${oldId}`)).toBeLessThan(
          calls.indexOf(post),
        );
      });
    });
  });

  it('an entry retired while its job is being sent stays out of the store', async () => {
    loop.ai.intercept = (_req, res) => {
      sendJson(res, 503, {});
      return true;
    };
    const id = await create();

    let release: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let sent: () => void;
    const arrived = new Promise<void>((resolve) => (sent = resolve));
    loop.ai.intercept = async (req) => {
      if (req.url === '/v1/ingestions') {
        sent();
        await released;
      }
      return false;
    };
    const reading = list();
    await arrived;
    expect((await retire(id)).json).toMatchObject({
      status: 'retired',
      removalPending: false,
    });
    release();
    expect((await reading).status).toBe(200);

    const entry = await loop.model(FaqEntry).findById(id);
    expect(entry.status).toBe('retired');
    expect(entry.ingestJobId).toBeUndefined();
    loop.clearAiCalls();
    await list();
    await list();
    expect(loop.aiCalls()).toEqual([]);
  });

  it('applyJob does not overwrite a newer state', async () => {
    const id = await create();
    const job = (status: string) => ({
      ...readContractJson<any>('ai-contract/job-succeeded-faq.json'),
      jobId: loop.ai.jobIdOf(id),
      documentId: id,
      status,
    });
    loop.ai.intercept = async (req, res) => {
      if (req.url !== '/v1/jobs/query') return false;
      // Một lượt đọc khác ghi `ready` trong lúc câu trả lời cũ còn trên đường.
      await loop
        .model(FaqEntry)
        .updateOne({ _id: id }, { $set: { ingestStatus: 'ready' } });
      sendJson(res, 200, { jobs: [job('running')] });
      return true;
    };
    expect((await list()).json[0].ingestStatus).toBe('ready');
  });
});
