import { Assessment } from 'src/model/schemas/assessment.schema';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  LecturerLoopSeed,
  seedLecturerLoop,
  TestUser,
} from '../../../test/helpers/lecturer-loop-app';
import {
  buildClassFixture,
  ClassFixture,
  insertClassFixture,
} from '../../../test/helpers/m6-fixtures';
import { ReportSourceService } from './report-source.service';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

describe('GET /assignments/:id/reports/questions', () => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;

  beforeEach(async () => {
    loop = await bootLecturerLoop({
      controllers: [ReportController],
      providers: [ReportService, ReportSourceService],
    });
    seed = await seedLecturerLoop(loop);

    const session = (assignmentId: string) => ({
      _id: newId(),
      userId: seed.student.userId,
      assignmentId,
    });
    const own = session(seed.assignmentA);
    const foreign = session(seed.assignmentB);
    await loop.model(ChatSession).insertMany([own, foreign]);
    const answer = (sessionId: string, extra: object = {}) => ({
      _id: newId(),
      sessionId,
      type: 'assistant',
      content: 'Nội dung trả lời bí mật',
      status: 'answered',
      citations: [
        { kind: 'spec', section: '3.2. Nhiệm vụ 2', sectionNo: '3.2' },
      ],
      ...extra,
    });
    const rated = answer(own._id, {
      feedback: { rating: 'wrong', reason: 'Lý do bí mật' },
    });
    await loop.model(Message).insertMany([
      {
        _id: newId(),
        sessionId: own._id,
        type: 'user',
        content: 'Câu hỏi bí mật',
      },
      rated,
      answer(own._id, { status: undefined, citations: undefined }),
      answer(foreign._id),
    ]);
    // Câu thứ hai: phiên đã xoá nên tin nhắn không còn.
    await loop.model(Escalation).insertMany([
      { assignmentId: seed.assignmentA, messageId: rated._id },
      { assignmentId: seed.assignmentA, messageId: newId() },
    ]);
  });

  afterEach(async () => {
    await loop?.close();
  });

  const report = (who: TestUser | null, id = seed.assignmentA) =>
    loop.call(who, 'GET', `/assignments/${id}/reports/questions`);

  it('counts only v2 answers of the assignment, in the contract shape', async () => {
    const r = await report(seed.lecturer);
    expect(r.status).toBe(200);
    const stats = {
      questions: 1,
      escalations: 1,
      rated: 1,
      wrong: 1,
      wrongRate: 1,
    };
    expect(r.json).toEqual({
      assignmentId: seed.assignmentA,
      generatedAt: expect.stringMatching(/^\d{4}-.*\.\d{3}Z$/),
      totals: {
        ...stats,
        declinedCode: 0,
        answeredByFaq: 0,
        byStatus: {
          answered: 1,
          general: 0,
          not_in_spec: 0,
          declined_code: 0,
          out_of_scope: 0,
          low_confidence: 0,
        },
      },
      sections: [{ key: '3.2', label: '3.2. Nhiệm vụ 2', ...stats }],
      unsectioned: {
        questions: 0,
        escalations: 0,
        rated: 0,
        wrong: 0,
        wrongRate: null,
      },
    });
    expect(r.text).not.toContain('bí mật');
    expect(r.text).not.toContain(seed.student.userId);
  });

  it('lets an admin read it', async () => {
    expect((await report(seed.admin)).status).toBe(200);
  });

  it.each(['outsider', 'student', 'demoted'] as const)(
    'gives 403 to %s',
    async (name) => {
      expect((await report(seed[name])).status).toBe(403);
    },
  );

  it('gives 404 for an unknown assignment and 401 without a cookie', async () => {
    expect((await report(seed.lecturer, newId())).status).toBe(404);
    expect((await report(null)).status).toBe(401);
  });
});

describe('GET /assignments/:id/reports/outcomes', () => {
  let loop: LecturerLoop;
  let fixture: ClassFixture;

  beforeEach(async () => {
    loop = await bootLecturerLoop({
      controllers: [ReportController],
      providers: [ReportService, ReportSourceService],
    });
    fixture = buildClassFixture();
    await insertClassFixture(loop, fixture);
  });

  afterEach(async () => {
    await loop?.close();
  });

  const report = (
    who: TestUser | null,
    { id = fixture.assignment._id, query = '' } = {},
  ) => loop.call(who, 'GET', `/assignments/${id}/reports/outcomes${query}`);

  it('matches the browser contract', async () => {
    const contract = readContractJson('browser-contract/report-outcomes.json');
    const r = await report(fixture.users.lecturer);
    expect(r.status).toBe(200);
    expect(r.json.generatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect({ ...r.json, generatedAt: contract.generatedAt }).toEqual(contract);
    expect(r.text).not.toContain('SV-0');
  });

  it('forbids students and other lecturers, allows admins', async () => {
    const { student, otherLecturer, admin } = fixture.users;
    for (const who of [student, otherLecturer]) {
      const r = await report(who);
      expect(r.status).toBe(403);
      expect(r.json).not.toHaveProperty('outcomes');
    }
    expect((await report(admin)).status).toBe(200);

    await loop
      .model(Assignment)
      .updateOne({ _id: fixture.assignment._id }, { status: 'draft' });
    expect((await report(otherLecturer)).status).toBe(404);
    expect((await report(admin)).status).toBe(200);
  });

  it('gives 401 without a cookie and 404 for an unknown assignment', async () => {
    const { lecturer } = fixture.users;
    expect((await report(null)).status).toBe(401);
    expect((await report(lecturer, { id: 'abc' })).status).toBe(404);
    expect((await report(lecturer, { id: newId() })).status).toBe(404);
  });

  it('includes drafts only on request', async () => {
    const { lecturer } = fixture.users;
    const r = await report(lecturer, { query: '?include=draft' });
    expect(r.json.basis).toEqual({
      statuses: ['draft', 'reviewed', 'released'],
      includesDrafts: true,
      studentCount: 4,
      pendingCount: 0,
    });
    expect((await report(lecturer, { query: '?include=all' })).status).toBe(
      400,
    );
  });

  it('empty class returns nulls not errors', async () => {
    await loop.model(Submission).deleteMany({});
    await loop.model(Assessment).deleteMany({});
    const r = await report(fixture.users.lecturer);
    expect(r.status).toBe(200);
    expect(r.json.basis).toMatchObject({ studentCount: 0, pendingCount: 0 });
    expect(r.json.outcomes).toEqual([
      expect.objectContaining({
        submissionCount: 0,
        meanAttainment: null,
        passRate: null,
        distribution: [0, 0, 0, 0, 0],
      }),
    ]);
    expect(r.json.courseOutcomes[0].meanAttainment).toBeNull();
    expect(r.json.criteria[0]).toMatchObject({
      assessedCount: 0,
      failRate: null,
      meanScore: null,
      topIssues: [],
    });
  });
});
