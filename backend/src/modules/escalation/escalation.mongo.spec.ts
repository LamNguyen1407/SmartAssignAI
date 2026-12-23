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
