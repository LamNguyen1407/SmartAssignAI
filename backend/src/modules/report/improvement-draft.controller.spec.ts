import { Logger } from '@nestjs/common';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { ImprovementDraft } from 'src/model/schemas/improvementDraft.schema';
import { Role, User } from 'src/model/schemas/user.schema';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { sendJson } from '../../../test/helpers/fake-ai-server';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  TestUser,
} from '../../../test/helpers/lecturer-loop-app';
import {
  buildBridgeMessages,
  buildClassFixture,
  ClassFixture,
  insertBridgeMessages,
  insertClassFixture,
  keyPaths,
} from '../../../test/helpers/m6-fixtures';
import { LLM_CONSENT_VERSION } from '../me/consent.service';
import { ImprovementDraftController } from './improvement-draft.controller';
import { ImprovementDraftService } from './improvement-draft.service';
import { ReportSourceService } from './report-source.service';
import { ReportService } from './report.service';

const REQUEST = readContractJson('ai-contract/improvement-draft-request.json');
const RESPONSE = readContractJson(
  'ai-contract/improvement-draft-response.json',
);
const VIEW = readContractJson('browser-contract/improvement-draft.json');
const DRAFT_URL = '/v1/reports/improvement-draft';

describe('/assignments/:id/reports/improvement-drafts', () => {
  let loop: LecturerLoop;
  let fixture: ClassFixture;
  let sent: any[];
  let logs: string[];

  // `graded` bài đã duyệt và `drafts` bài còn nháp, từ lớp gấp đôi của F-M6-1.
  const boot = async ({
    graded = 6,
    drafts = 2,
    chat = true,
    change = () => undefined,
    answer = { status: 200, body: RESPONSE },
    draftTimeoutMs = 2000,
    consentVersion = LLM_CONSENT_VERSION,
  }: {
    graded?: number;
    drafts?: number;
    chat?: boolean;
    change?: (fixture: ClassFixture) => void;
    answer?: { status: number; body: unknown } | null;
    draftTimeoutMs?: number;
    consentVersion?: number;
  } = {}) => {
    loop = await bootLecturerLoop(
      {
        controllers: [ImprovementDraftController],
        providers: [
          ImprovementDraftService,
          ReportService,
          ReportSourceService,
        ],
      },
      undefined,
      { draftTimeoutMs },
    );
    fixture = buildClassFixture({ copies: 2 });
    const inClass = new Set(
      fixture.submissions
        .filter(({ mode }) => mode === 'assessment')
        .map(({ _id }) => _id),
    );
    const byStatus = (isDraft: boolean) =>
      fixture.assessments.filter(
        ({ submissionId, status }) =>
          inClass.has(submissionId) && (status === 'draft') === isDraft,
      );
    const ordered = [...byStatus(false), ...byStatus(true)];
    ordered.slice(graded).forEach((a) => (a.status = 'draft'));
    const dropped = new Set(ordered.slice(graded + drafts));
    fixture.assessments = fixture.assessments.filter((a) => !dropped.has(a));
    change(fixture);
    await insertClassFixture(loop, fixture);
    await loop.model(User).insertMany(
      Object.values(fixture.users).map(({ userId, role }) => ({
        _id: userId,
        role,
        llmConsentAt: new Date(),
        llmConsentVersion: consentVersion,
      })),
    );
    if (chat) {
      await insertBridgeMessages(
        loop,
        buildBridgeMessages(fixture, { copies: 2 }),
      );
    }
    loop.ai.intercept = (req, res) => {
      if (req.url !== DRAFT_URL) return false;
      sent.push(req.json);
      if (answer) sendJson(res, answer.status, answer.body);
      return true;
    };
  };

  beforeEach(() => {
    sent = [];
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((line: string) => void logs.push(line));
    }
  });

  afterEach(async () => {
    await loop?.close();
    jest.restoreAllMocks();
  });

  const base = (id = fixture.assignment._id) =>
    `/assignments/${id}/reports/improvement-drafts`;
  const create = (who: TestUser = fixture.users.lecturer) =>
    loop.call(who, 'POST', base(), {});
  const patch = (
    draftId: string,
    editedText: string,
    who: TestUser = fixture.users.lecturer,
    assignmentId = fixture.assignment._id,
  ) =>
    loop.call(who, 'PATCH', `${base(assignmentId)}/${draftId}`, {
      editedText,
    });
  const stored = () => loop.model(ImprovementDraft).docs;
  const seedDraft = async (fields: object = {}) => {
    const _id = newId();
    await loop.model(ImprovementDraft).insertMany([
      {
        _id,
        assignmentId: fixture.assignment._id,
        createdBy: fixture.users.lecturer.userId,
        aiText: 'Bản của AI',
        editedText: null,
        status: 'ai_draft',
        model: 'm',
        promptVersion: 'v',
        traceId: null,
        ...fields,
      },
    ]);
    return _id;
  };
  const expectRefusal = (r: any, statusCode: number, code: string) => {
    expect(r.status).toBe(statusCode);
    expect(r.json).toEqual({ statusCode, code, message: expect.any(String) });
    expect(stored()).toHaveLength(0);
  };

  it('stores the draft and answers with the browser contract', async () => {
    await boot();
    const r = await create();
    expect(r.status).toBe(201);
    const { id, createdAt, updatedAt } = VIEW;
    expect({ ...r.json, id, createdAt, updatedAt }).toEqual(VIEW);
    expect(r.json.id).toMatch(/^[0-9a-f]{24}$/);
    expect(r.json.createdAt).toMatch(/^\d{4}-.*\.\d{3}Z$/);
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({
      createdBy: fixture.users.lecturer.userId,
      sourceSnapshot: { rows: 1, generatedAt: expect.any(Date) },
    });

    const line = logs.filter((l) => l.includes(fixture.assignment._id));
    expect(line).toHaveLength(1);
    expect(line[0]).toContain('requestId=');
    expect(logs.join()).not.toContain('Gợi ý');
  });

  it('draft request equals the contract example', async () => {
    await boot();
    await create();
    const [body] = sent;
    expect(body.userRef).toMatch(/^[0-9a-f]{16,64}$/);
    expect(body.requestId).toMatch(/^[A-Za-z0-9._-]{8,128}$/);
    expect({
      ...body,
      requestId: REQUEST.requestId,
      userRef: REQUEST.userRef,
    }).toEqual(REQUEST);
  });

  it('draft request carries only aggregate keys', async () => {
    await boot();
    await create();
    const allowed = new Set(keyPaths(REQUEST));
    const paths = keyPaths(sent[0]);
    expect(paths.filter((path) => !allowed.has(path))).toEqual([]);
    expect(
      paths.filter((path) => /studentLabel|studentRef|userId/.test(path)),
    ).toEqual([]);
    expect(JSON.stringify(sent[0])).not.toContain('SV-');
  });

  it.each([
    [4, 0],
    [4, 3],
  ])(
    'a class of four gets no draft: %i graded, %i still draft',
    async (graded, drafts) => {
      await boot({ graded, drafts });
      expectRefusal(await create(), 409, 'class_too_small');
      expect(sent).toHaveLength(0);
    },
  );

  it('counts a student who may have handed in both ways once', async () => {
    // Ba người tự nộp, và ba bài trong tệp nộp cả lớp có thể là của chính họ.
    await boot({
      change: ({ submissions }) =>
        submissions
          .filter(({ studentRef }) => studentRef >= 'SV-06')
          .forEach((s) => (s.source = 'student')),
    });
    expectRefusal(await create(), 409, 'class_too_small');
    expect(sent).toHaveLength(0);
  });

  it('a class of five gets a draft', async () => {
    await boot({ graded: 5, drafts: 0 });
    expect((await create()).status).toBe(201);
  });

  it('refuses an empty bridge without calling ai-api', async () => {
    await boot({
      graded: 5,
      chat: false,
      change: ({ criteria }) => (criteria[0].specSections = []),
    });
    expectRefusal(await create(), 409, 'bridge_empty');
    expect(sent).toHaveLength(0);
  });

  it('refuses an assignment without a current spec', async () => {
    await boot({
      change: ({ assignment }) => (assignment.currentSpecId = null),
    });
    expectRefusal(await create(), 409, 'spec_not_confirmed');
    expect(sent).toHaveLength(0);
  });

  it('asks for the current LLM consent before anything is sent', async () => {
    await boot({ consentVersion: LLM_CONSENT_VERSION - 1 });
    const { lecturer, admin } = fixture.users;
    for (const who of [lecturer, admin]) {
      expectRefusal(await create(who), 409, 'llm_consent_required');
    }
    expect(sent).toHaveLength(0);
    // Xem và sửa nháp đã có không gửi gì cho nhà cung cấp.
    const id = await seedDraft();
    expect((await loop.call(lecturer, 'GET', base())).status).toBe(200);
    expect((await patch(id, 'Sửa')).status).toBe(200);
  });

  it('cuts a heading longer than the contract allows', async () => {
    await boot({
      change: ({ spec }) =>
        (spec.ingestSummary.outline[0].sectionPath = [
          `3.2. ${'á'.repeat(300)}`,
        ]),
    });
    await create();
    expect(Array.from(sent[0].rows[0].title)).toHaveLength(200);
  });

  it('sends the 200 rows with the most questions, then the highest fail rate', async () => {
    const quiet = Array.from({ length: 205 }, (_, i) => `1.${i + 1}`);
    await boot({
      change: ({ criteria, assessments }) => {
        const [c2] = criteria;
        c2.specSections = [...quiet, '3.2'];
        criteria.push({
          ...c2,
          _id: newId(),
          code: 'C3',
          specSections: ['2.7'],
        });
        for (const assessment of assessments) {
          assessment.criteria.push({
            ...assessment.criteria[0],
            code: 'C3',
            score: 0,
            lecturerScore: null,
            lecturerLevel: null,
          });
        }
      },
    });
    expect((await create()).status).toBe(201);
    // 3.2 có câu hỏi, 2.7 không ai đạt; hàng gửi đi vẫn theo thứ tự mục.
    expect(sent[0].rows.map(({ section }) => section)).toEqual([
      ...quiet.slice(0, 198),
      '2.7',
      '3.2',
    ]);
    expect(stored()[0].sourceSnapshot.rows).toBe(200);
  });

  // Xếp theo số thật thì việc mục 1.205 có mặt lộ số câu hỏi của một nhóm dưới 5 người.
  it.each([
    [200, false],
    [199, true],
  ])(
    'a section with a masked count ranks as one question (%i busier sections)',
    async (busier, kept) => {
      const sections = Array.from({ length: 205 }, (_, i) => `1.${i + 1}`);
      await boot({
        chat: false,
        change: ({ criteria }) => (criteria[0].specSections = sections),
      });
      const sessions = Array.from({ length: 6 }, () => ({
        _id: newId(),
        userId: newId(),
        assignmentId: fixture.assignment._id,
      }));
      const ask = (sessionId: string, asked: string[]) => ({
        _id: newId(),
        sessionId,
        type: 'assistant',
        status: 'answered',
        citations: asked.map((sectionNo) => ({
          kind: 'spec',
          section: sectionNo,
          sectionNo,
        })),
      });
      const [one, ...many] = sessions.map(({ _id }) => _id);
      await insertBridgeMessages(loop, {
        sessions,
        messages: [
          ...many.map((id) => ask(id, sections.slice(0, busier))),
          ...Array.from({ length: 20 }, () => ask(one, ['1.205'])),
        ],
        escalations: [],
      });
      expect((await create()).status).toBe(201);
      const { rows } = sent[0];
      expect(rows).toHaveLength(200);
      expect(rows[0].questionCount).toBe(5);
      const small = rows.find(({ section }) => section === '1.205');
      expect(small?.questionCount).toBe(kept ? null : undefined);
    },
  );

  it('times out to 503 without saving', async () => {
    await boot({ answer: null, draftTimeoutMs: 200 });
    const startedAt = Date.now();
    expectRefusal(await create(), 503, 'ai_unavailable');
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it('answers 502 when ai-api rejects the request', async () => {
    await boot({
      answer: { status: 422, body: { code: 'invalid_request', message: 'x' } },
    });
    expectRefusal(await create(), 502, 'upstream_rejected');
  });

  it.each(['usage', 'promptVersion'])(
    'answers 503 when ai-api leaves out %s',
    async (field) => {
      await boot({
        answer: { status: 200, body: { ...RESPONSE, [field]: undefined } },
      });
      expectRefusal(await create(), 503, 'ai_unavailable');
    },
  );

  it('hides a group that is large enough only with the lecturer', async () => {
    await boot();
    await create();
    expect(sent[0].rows[0].questionCount).toBe(6);
    // Hai trong sáu người hỏi thật ra là giảng viên và admin.
    const [first, second] = loop.model(ChatSession).docs;
    await loop.model(User).insertMany([
      { _id: first.userId, role: Role.LECTURE },
      { _id: second.userId, role: Role.ADMIN },
    ]);
    await create();
    expect(sent[1].rows[0].questionCount).toBeNull();
  });

  it('PATCH keeps the AI text beside the edited one', async () => {
    await boot();
    const id = (await create()).json.id;
    const r = await patch(id, '  Bản sửa ');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      id,
      aiGenerated: true,
      status: 'edited',
      aiText: RESPONSE.draft,
      editedText: 'Bản sửa',
    });
    expect((await patch(id, '   ')).status).toBe(400);
    expect((await patch(id, 'a'.repeat(20001))).status).toBe(400);
    expect((await patch(id, 'a'.repeat(20000))).status).toBe(200);
    expect(stored()[0].aiText).toBe(RESPONSE.draft);
  });

  it('cannot edit a draft through another assignment', async () => {
    await boot();
    const other = newId();
    await loop
      .model(Assignment)
      .insertMany([{ ...fixture.assignment, _id: other }]);
    const foreign = await seedDraft({ assignmentId: other });
    expect((await patch(foreign, 'Sửa')).status).toBe(404);
    expect((await patch('abc', 'Sửa')).status).toBe(404);
    expect((await patch(newId(), 'Sửa')).status).toBe(404);
    expect(stored()[0]).toMatchObject({ status: 'ai_draft', editedText: null });
  });

  it('is for the lecturers of the assignment and admins', async () => {
    await boot();
    const id = await seedDraft();
    const { otherLecturer, student, admin } = fixture.users;
    for (const who of [otherLecturer, student]) {
      expect((await create(who)).status).toBe(403);
      expect((await loop.call(who, 'GET', base())).status).toBe(403);
      expect((await patch(id, 'Sửa', who)).status).toBe(403);
    }
    expect(sent).toHaveLength(0);
    expect((await loop.call(null, 'GET', base())).status).toBe(401);
    expect((await loop.call(admin, 'GET', base())).status).toBe(200);
    expect((await patch(id, 'Sửa', admin)).status).toBe(200);
  });

  it('lists the newest twenty', async () => {
    await boot();
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      ids.push(
        await seedDraft({ createdAt: new Date(Date.UTC(2026, 0, i + 1)) }),
      );
    }
    const r = await loop.call(fixture.users.lecturer, 'GET', base());
    expect(r.status).toBe(200);
    expect(r.json.map(({ id }) => id)).toEqual(ids.reverse().slice(0, 20));
  });
});
