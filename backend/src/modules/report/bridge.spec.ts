import { Assignment } from 'src/model/schemas/assignment.schema';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import {
  bootLecturerLoop,
  LecturerLoop,
  TestUser,
} from '../../../test/helpers/lecturer-loop-app';
import {
  BridgeMessages,
  buildBridgeMessages,
  buildClassFixture,
  ClassFixture,
  insertBridgeMessages,
  insertClassFixture,
} from '../../../test/helpers/m6-fixtures';
import { buildQuestionReport } from './question-report';
import { ReportSourceService } from './report-source.service';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

describe('GET /assignments/:id/reports/bridge', () => {
  let loop: LecturerLoop;
  let fixture: ClassFixture;
  let chat: BridgeMessages;

  const boot = async (copies = 1) => {
    loop = await bootLecturerLoop({
      controllers: [ReportController],
      providers: [ReportService, ReportSourceService],
    });
    fixture = buildClassFixture({ copies });
    chat = buildBridgeMessages(fixture, { copies });
    await insertClassFixture(loop, fixture);
    await insertBridgeMessages(loop, chat);
  };

  afterEach(async () => {
    await loop?.close();
  });

  const get = (who: TestUser | null, path = 'bridge') =>
    loop.call(
      who,
      'GET',
      `/assignments/${fixture.assignment._id}/reports/${path}`,
    );

  it('matches the browser contract', async () => {
    await boot();
    const contract = readContractJson('browser-contract/report-bridge.json');
    const r = await get(fixture.users.lecturer);
    expect(r.status).toBe(200);
    expect(r.json.generatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect({ ...r.json, generatedAt: contract.generatedAt }).toEqual(contract);
    expect(r.text).not.toContain('SV-0');
    for (const { userId } of chat.sessions) {
      expect(r.text).not.toContain(userId);
    }
  });

  it('forbids students and other lecturers, allows admins', async () => {
    await boot();
    const { student, otherLecturer, admin } = fixture.users;
    for (const who of [student, otherLecturer]) {
      const r = await get(who);
      expect(r.status).toBe(403);
      expect(r.json).not.toHaveProperty('rows');
    }
    expect((await get(null)).status).toBe(401);
    expect((await get(admin)).status).toBe(200);

    await loop
      .model(Assignment)
      .updateOne({ _id: fixture.assignment._id }, { status: 'draft' });
    expect((await get(otherLecturer)).status).toBe(404);
  });

  it('counts drafts only on request', async () => {
    await boot();
    const failRate = async (path: string) =>
      (await get(fixture.users.lecturer, path)).json.rows[0].criteria[0]
        .failRate;
    expect(await failRate('bridge')).toBe(0.333333);
    expect(await failRate('bridge?include=draft')).toBe(0.5);
    expect(
      (await get(fixture.users.lecturer, 'bridge?include=all')).status,
    ).toBe(400);
  });

  it('gives group sizes in people for the improvement draft', async () => {
    await boot(2);
    const { view, groups } = await loop
      .get(ReportService)
      .bridgeWithGroups(fixture.users.lecturer, fixture.assignment._id, false);
    expect(view.rows[0]).toMatchObject({
      questionCount: 6,
      escalationCount: 2,
      wrongFeedbackRate: 0.5,
      criteria: [{ failRate: 0.333333, meanScore: 0.666667 }],
    });
    expect(view.unmapped).toEqual({ questionCount: 2, escalationCount: 0 });
    expect(groups.sections.get('3.2')).toEqual({
      askers: 6,
      escalators: 2,
      raters: 4,
    });
    expect(groups.unmapped).toEqual({ askers: 2, escalators: 0, raters: 0 });
    expect(groups.codeAskers).toBe(2);
  });

  it('keeps the question report on its own section keys', async () => {
    await boot();
    const expected = buildQuestionReport({
      assignmentId: fixture.assignment._id,
      messages: chat.messages.map(({ _id, ...message }) => ({
        id: _id,
        ...message,
      })),
      escalatedMessageIds: new Set(
        chat.escalations.map(({ messageId }) => messageId),
      ),
      now: new Date(),
    });
    expect(expected.sections.map(({ key }) => key)).toEqual(['3.2', '3.2.1']);
    const r = await get(fixture.users.lecturer, 'questions');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      ...expected,
      generatedAt: expect.any(String),
    });
  });
});
