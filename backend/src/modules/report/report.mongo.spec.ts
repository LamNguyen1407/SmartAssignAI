import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { Message } from 'src/model/schemas/message.schema';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  LecturerLoopSeed,
  seedEscalation,
  seedLecturerLoop,
} from '../../../test/helpers/lecturer-loop-app';
import { describeMongo } from '../../../test/helpers/mongo-test';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

describeMongo('GET /assignments/:id/reports/questions (MongoDB)', (uri) => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;

  beforeAll(async () => {
    loop = await bootLecturerLoop(
      { controllers: [ReportController], providers: [ReportService] },
      uri,
    );
    seed = await seedLecturerLoop(loop);
  });

  afterAll(async () => {
    await loop?.close();
  });

  it('counts status, section, FAQ, rating and escalation from real documents', async () => {
    const { sessionId, messageId } = await seedEscalation(loop, seed);
    const citation = (extra: object) => ({
      n: 1,
      kind: 'spec',
      ref: 'p1',
      documentId: seed.specA,
      version: 2,
      section: '3.2. Nhiệm vụ 2',
      sectionNo: '3.2',
      page: null,
      quote: 'Trích dẫn',
      ...extra,
    });
    const answer = (extra: object) => ({
      sessionId,
      type: 'assistant',
      content: 'Trả lời',
      status: 'answered',
      ...extra,
    });
    await loop.model(Message).insertMany([
      { sessionId, type: 'user', content: 'Câu hỏi' },
      answer({
        _id: messageId,
        citations: [citation({})],
        feedback: { rating: 'wrong', reason: 'Sai số', updatedAt: new Date() },
      }),
      answer({ citations: [citation({ kind: 'faq', sectionNo: null })] }),
      answer({ _id: newId(), status: 'not_in_spec' }),
      answer({ status: undefined }),
    ]);
    expect(await loop.model(ChatSession).countDocuments()).toBe(1);
    expect(await loop.model(Escalation).countDocuments()).toBe(1);

    const r = await loop.call(
      seed.lecturer,
      'GET',
      `/assignments/${seed.assignmentA}/reports/questions`,
    );
    expect(r.status).toBe(200);
    expect(r.json.totals).toMatchObject({
      questions: 3,
      escalations: 1,
      rated: 1,
      wrong: 1,
      answeredByFaq: 1,
      byStatus: { answered: 2, not_in_spec: 1 },
    });
    expect(r.json.sections).toEqual([
      {
        key: '3.2',
        label: '3.2. Nhiệm vụ 2',
        questions: 1,
        escalations: 1,
        rated: 1,
        wrong: 1,
        wrongRate: 1,
      },
    ]);
  });
});
