import { Logger } from '@nestjs/common';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { FaqEntry } from 'src/model/schemas/faqEntry.schema';
import { Notification } from 'src/model/schemas/notification.schema';
import {
  bootLecturerLoop,
  crashOnce,
  crashOnSet,
  LecturerLoop,
  LecturerLoopSeed,
  seedEscalation,
  seedLecturerLoop,
} from '../../../test/helpers/lecturer-loop-app';
import { describeMongo } from '../../../test/helpers/mongo-test';
import { AiClientService } from '../ai/ai-client.service';
import { FaqController } from '../faq/faq.controller';
import { FaqService } from '../faq/faq.service';
import { NotificationController } from '../notification/notification.controller';
import { NotificationService } from '../notification/notification.service';
import { EscalationController } from './escalation.controller';
import { EscalationService } from './escalation.service';

describeMongo('Answering under races and crashes (MongoDB)', (uri) => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;

  beforeAll(async () => {
    loop = await bootLecturerLoop(
      {
        controllers: [
          EscalationController,
          FaqController,
          NotificationController,
        ],
        providers: [EscalationService, FaqService, NotificationService],
      },
      uri,
    );
    seed = await seedLecturerLoop(loop);
  });

  afterAll(async () => {
    await loop?.close();
  });

  beforeEach(() => {
    for (const level of ['error', 'warn', 'log', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    loop.clearAiCalls();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const answer = (id: string, text: string, who = seed.lecturer) =>
    loop.call(who, 'POST', `/escalations/${id}/answer`, { answer: text });

  // Một FAQ, một documentId được nạp, một thông báo cho mỗi câu chuyển.
  async function expectOneOutcome(id: string, text: string) {
    const faqs = await loop.model(FaqEntry).find({ sourceEscalationId: id });
    expect(faqs).toHaveLength(1);
    const [faq] = faqs;
    expect(faq).toMatchObject({ status: 'published', answer: text });
    expect(faq.ingestJobId).toBeDefined();
    const escalation = await loop.model(Escalation).findById(id);
    expect(escalation.status).toBe('answered');
    expect(String(escalation.faqEntryId)).toBe(String(faq._id));
    expect(escalation.settledAt).toBeDefined();
    expect(new Set(loop.aiCalls())).toEqual(new Set([`POST ${faq._id}`]));
    const notifications = await loop
      .model(Notification)
      .find({ subjectId: id });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].payload.faq.answer).toBe(text);
  }

  it('two lecturers answering at once: one wins, the other leaves nothing behind', async () => {
    for (let round = 0; round < 10; round++) {
      const { id } = await seedEscalation(loop, seed);
      loop.clearAiCalls();
      const texts = ['Của người thứ nhất', 'Của người thứ hai'];
      const results = await Promise.all([
        answer(id, texts[0], seed.lecturer),
        answer(id, texts[1], seed.colleague),
      ]);
      const statuses = results.map((r) => r.status);
      expect([...statuses].sort()).toEqual([201, 409]);
      await expectOneOutcome(id, texts[statuses.indexOf(201)]);
    }
  });

  it('one lecturer sending twice at once gets one FAQ entry', async () => {
    for (let round = 0; round < 5; round++) {
      const { id } = await seedEscalation(loop, seed);
      loop.clearAiCalls();
      const results = await Promise.all([answer(id, 'Có.'), answer(id, 'Có.')]);
      expect(results.some((r) => r.status === 201)).toBe(true);
      for (const r of results) expect([201, 409]).toContain(r.status);
      await expectOneOutcome(id, 'Có.');
    }
  });

  // Thông báo là bản chép nội dung FAQ: sửa hoặc rút FAQ phải tới được người đã nhận.
  describe('a FAQ entry that changes after the asker was told', () => {
    const inbox = async (id: string) => {
      const r = await loop.call(seed.student, 'GET', '/notifications');
      return r.json.filter((n: any) => n.payload.escalationId === id);
    };
    const createFaq = async (): Promise<string> =>
      (
        await loop.call(seed.lecturer, 'POST', '/faq', {
          assignmentId: seed.assignmentA,
          question: 'Hạn nộp là ngày nào?',
          answer: 'Bản A',
        })
      ).json.id;
    const link = (id: string, faqEntryId: string) =>
      loop.call(seed.lecturer, 'POST', `/escalations/${id}/link`, {
        faqEntryId,
      });
    const revise = (faqId: string, text: string) =>
      loop.call(seed.lecturer, 'POST', `/faq/${faqId}/revise`, {
        question: 'Hạn nộp là ngày nào?',
        answer: text,
      });
    const retire = (faqId: string) =>
      loop.call(seed.lecturer, 'POST', `/faq/${faqId}/retire`);
    const readFaqs = () =>
      loop.call(seed.colleague, 'GET', `/faq?assignmentId=${seed.assignmentA}`);
    const markRead = async (id: string) => {
      const [notice] = await inbox(id);
      const r = await loop.call(
        seed.student,
        'POST',
        `/notifications/${notice.id}/read`,
      );
      expect(r.status).toBe(204);
    };
    const expectNotice = async (id: string, text: string, faqId: string) => {
      const notices = await inbox(id);
      expect(notices).toHaveLength(1);
      expect(notices[0].payload).toMatchObject({
        faq: { id: faqId, question: 'Hạn nộp là ngày nào?', answer: text },
        note: null,
      });
      expect(notices[0].readAt).toBeNull();
    };
    const expectWithdrawn = async (id: string) => {
      const notices = await inbox(id);
      expect(notices).toHaveLength(1);
      expect(notices[0].payload).toMatchObject({
        escalationId: id,
        status: 'answered',
        faq: null,
        note: 'Giảng viên đã rút câu trả lời này.',
      });
      expect(notices[0].readAt).toBeNull();
    };

    it('answer then revise: the notice carries the new text and is unread, once', async () => {
      const { id } = await seedEscalation(loop, seed);
      const other = await seedEscalation(loop, seed);
      const answered = await answer(id, 'Bản A');
      await answer(other.id, 'Câu khác');
      await markRead(id);
      await markRead(other.id);

      const revised = await revise(answered.json.faq.id, 'Bản B');
      expect(revised.status).toBe(201);
      await expectNotice(id, 'Bản B', revised.json.id);
      const [untouched] = await inbox(other.id);
      expect(untouched.payload.faq.answer).toBe('Câu khác');
      expect(untouched.readAt).not.toBeNull();

      // Chạy lại không đánh dấu chưa đọc lần nữa.
      await markRead(id);
      await retire(answered.json.faq.id);
      await readFaqs();
      expect((await inbox(id))[0].readAt).not.toBeNull();
    });

    it('link then retire: every asker is told the answer was withdrawn', async () => {
      const faqId = await createFaq();
      const first = await seedEscalation(loop, seed);
      const second = await seedEscalation(loop, seed);
      for (const { id } of [first, second]) {
        expect((await link(id, faqId)).status).toBe(200);
        await markRead(id);
      }
      expect((await retire(faqId)).status).toBe(200);
      await expectWithdrawn(first.id);
      await expectWithdrawn(second.id);
    });

    it('revised twice: the notice ends on the last text', async () => {
      const { id } = await seedEscalation(loop, seed);
      const a = (await answer(id, 'Bản A')).json.faq.id;
      const b = (await revise(a, 'Bản B')).json.id;
      const c = (await revise(b, 'Bản C')).json.id;
      await expectNotice(id, 'Bản C', c);
    });

    it.each(['revise', 'retire'] as const)(
      'a crash between %s and the notice is healed by the next GET /faq',
      async (action) => {
        const { id } = await seedEscalation(loop, seed);
        const a = (await answer(id, 'Bản A')).json.faq.id;
        await markRead(id);
        const crashed = crashOnce(loop.model(Notification), 'updateMany');
        const r = await (action === 'revise' ? revise(a, 'Bản B') : retire(a));
        expect(r.status).toBe(500);
        expect(crashed()).toBe(true);
        expect((await inbox(id))[0].payload.faq.answer).toBe('Bản A');

        expect((await readFaqs()).status).toBe(200);
        if (action === 'retire') return expectWithdrawn(id);
        const b = await loop.model(FaqEntry).findOne({ revisionOf: a });
        await expectNotice(id, 'Bản B', String(b._id));
      },
    );

    it('a late repair of A → B ends on C when B was revised in between', async () => {
      const { id } = await seedEscalation(loop, seed);
      const a = (await answer(id, 'Bản A')).json.faq.id;
      crashOnce(loop.model(Notification), 'updateMany');
      expect((await revise(a, 'Bản B')).status).toBe(500);
      const b = await loop.model(FaqEntry).findOne({ revisionOf: a });
      const c = (await revise(String(b._id), 'Bản C')).json.id;
      await readFaqs();
      await expectNotice(id, 'Bản C', c);
    });

    it.each(['revise', 'retire'] as const)(
      '%s after a failed notice: the resumed notice has the current state',
      async (action) => {
        const { id } = await seedEscalation(loop, seed);
        crashOnce(loop.get(NotificationService), 'notify');
        const a = (await answer(id, 'Bản A')).json.faq.id;
        const r = await (action === 'revise' ? revise(a, 'Bản B') : retire(a));
        expect(await inbox(id)).toHaveLength(0);
        const inserted = jest.spyOn(loop.get(NotificationService), 'notify');
        await loop.call(seed.colleague, 'GET', '/escalations');
        // Đúng ngay từ lần chèn, không chèn chữ cũ rồi mới sửa.
        expect(inserted.mock.lastCall[1].payload.faq).toEqual(
          action === 'revise'
            ? expect.objectContaining({ answer: 'Bản B' })
            : null,
        );
        if (action === 'retire') return expectWithdrawn(id);
        await expectNotice(id, 'Bản B', r.json.id);
      },
    );

    it.each(['revise', 'retire'] as const)(
      '%s that finishes just before the notice of a link is written still reaches the asker',
      async (action) => {
        const faqId = await createFaq();
        const { id } = await seedEscalation(loop, seed);
        const notifications = loop.get(NotificationService);
        const notify = notifications.notify.bind(notifications);
        let changed: { status: number; json: any };
        jest
          .spyOn(notifications, 'notify')
          .mockImplementationOnce(async (...args) => {
            changed = await (action === 'revise'
              ? revise(faqId, 'Bản B')
              : retire(faqId));
            return notify(...args);
          });
        expect((await link(id, faqId)).status).toBe(200);
        expect(changed.status).toBeLessThan(300);
        if (action === 'retire') return expectWithdrawn(id);
        await expectNotice(id, 'Bản B', changed.json.id);
      },
    );

    it('link racing revise and retire never leaves a retired text', async () => {
      for (let round = 0; round < 10; round++) {
        const faqId = await createFaq();
        const { id } = await seedEscalation(loop, seed);
        const [linked, changed] = await Promise.all([
          link(id, faqId),
          round % 2 ? revise(faqId, 'Bản B') : retire(faqId),
        ]);
        expect(changed.status).toBeLessThan(300);
        if (linked.status === 409) {
          expect(await inbox(id)).toHaveLength(0);
        } else if (round % 2) {
          await expectNotice(id, 'Bản B', changed.json.id);
        } else {
          await expectWithdrawn(id);
        }
      }
    });
  });

  describe('a process that dies between two steps of answer', () => {
    const faq = () => loop.model(FaqEntry);
    const escalations = () => loop.model(Escalation);
    const ai = () => loop.get(AiClientService);
    // Lỗi của `notify` không làm hỏng câu trả lời (C6b) nên route vẫn 201.
    const points: [string, number, () => () => boolean][] = [
      ['creating the FAQ entry', 500, () => crashOnce(faq(), 'create')],
      [
        'linking the FAQ entry',
        500,
        () => crashOnSet(escalations(), 'faqEntryId'),
      ],
      ['sending the job', 500, () => crashOnce(ai(), 'createIngestion')],
      ['recording the job', 500, () => crashOnSet(faq(), 'ingestJobId')],
      [
        'notifying the asker',
        201,
        () => crashOnce(loop.get(NotificationService), 'notify'),
      ],
      [
        'recording that it is settled',
        500,
        () => crashOnSet(escalations(), 'settledAt'),
      ],
    ];
    const recoveries: [string, (id: string) => Promise<{ status: number }>][] =
      [
        [
          'the same lecturer answers again',
          (id) => answer(id, 'Nội dung khác'),
        ],
        [
          'someone else only reads the list',
          () => loop.call(seed.colleague, 'GET', '/escalations'),
        ],
      ];

    describe.each(points)('before %s', (_point, status, arm) => {
      it.each(recoveries)('recovers when %s', async (_name, recover) => {
        const { id } = await seedEscalation(loop, seed);
        const crashed = arm();
        expect((await answer(id, 'Nội dung đầu')).status).toBe(status);
        expect(crashed()).toBe(true);
        expect((await escalations().findById(id)).settledAt).toBeUndefined();
        expect((await answer(id, 'Chen ngang', seed.colleague)).status).toBe(
          409,
        );

        expect((await recover(id)).status).toBeLessThan(300);
        await expectOneOutcome(id, 'Nội dung đầu');
      });
    });
  });
});
