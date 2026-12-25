import { Assessment } from 'src/model/schemas/assessment.schema';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Course } from 'src/model/schemas/course.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { ImprovementDraft } from 'src/model/schemas/improvementDraft.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { newId } from '../../../test/helpers/fake-model';
import {
  bootLecturerLoop,
  LecturerLoop,
  LecturerLoopSeed,
  seedEscalation,
  seedLecturerLoop,
} from '../../../test/helpers/lecturer-loop-app';
import { describeMongo } from '../../../test/helpers/mongo-test';
import { ImprovementDraftController } from './improvement-draft.controller';
import { ImprovementDraftService } from './improvement-draft.service';
import { ReportSourceService } from './report-source.service';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';

describeMongo('GET /assignments/:id/reports (MongoDB)', (uri) => {
  let loop: LecturerLoop;
  let seed: LecturerLoopSeed;

  beforeAll(async () => {
    loop = await bootLecturerLoop(
      {
        controllers: [ReportController, ImprovementDraftController],
        providers: [
          ReportService,
          ReportSourceService,
          ImprovementDraftService,
        ],
      },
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

  it('section numbers survive the projection', async () => {
    const assignmentId = seed.assignmentB;
    const sessionId = newId();
    await loop.model(ChatSession).insertMany([
      {
        _id: sessionId,
        userId: newId(),
        courseId: seed.courseId,
        title: 'Phiên',
        assignmentId,
      },
    ]);
    await loop.model(Message).insertMany([
      {
        sessionId,
        type: 'assistant',
        content: 'Trả lời',
        status: 'answered',
        citations: [
          {
            n: 1,
            kind: 'spec',
            ref: 'p1',
            documentId: seed.specB,
            version: 1,
            section: 'Nhiệm vụ 2',
            sectionNo: '3.2',
            page: null,
            quote: 'Trích dẫn',
          },
        ],
      },
    ]);
    const r = await loop.call(
      seed.outsider,
      'GET',
      `/assignments/${assignmentId}/reports/questions`,
    );
    // Các test sau đếm câu hỏi của cùng bài tập lớn.
    await loop.model(Message).deleteMany({ sessionId });
    await loop.model(ChatSession).deleteMany({ _id: sessionId });
    expect(r.status).toBe(200);
    expect(r.json.sections).toMatchObject([
      { key: '3.2', label: 'Nhiệm vụ 2', questions: 1 },
    ]);
  });

  it('outcomes reads real documents, one latest submission per student', async () => {
    const assignmentId = seed.assignmentA;
    await loop
      .model(Course)
      .updateOne(
        { _id: seed.courseId },
        { $set: { outcomes: [{ code: 'L.O.1', description: 'Mô tả môn' }] } },
      );
    await loop.model(Assignment).updateOne(
      { _id: assignmentId },
      {
        $set: {
          outcomes: [
            {
              code: 'CĐR1',
              description: 'Mô tả đề',
              courseOutcomeCodes: ['L.O.1'],
            },
          ],
        },
      },
    );
    await loop.model(Criterion).insertMany([
      {
        assignmentId,
        code: 'C1',
        title: 'Tiêu chí',
        evidence: 'review',
        outcomeCodes: ['CĐR1'],
        config: {},
        specSections: ['3.2'],
      },
    ]);
    // Bài mới của SV-01 đứng trước bài cũ, nên thứ tự đọc không giúp chọn đúng.
    const rows = [
      { source: 'bulk', studentRef: 'SV-01', day: 5, level: 1 },
      { source: 'student', studentRef: 'SV-01', day: 9, level: 0 },
      {
        source: 'student',
        studentRef: 'SV-01',
        day: 2,
        level: 3,
        status: 'released',
      },
      { source: 'student', studentRef: 'SV-02', day: 3, level: 3 },
    ].map((row) => ({ status: 'reviewed', submissionId: newId(), ...row }));
    await loop.model(Submission).insertMany(
      rows.map(({ submissionId, source, studentRef, day }) => ({
        _id: submissionId,
        assignmentId,
        mode: 'assessment',
        source,
        studentRef,
        uploadedBy: seed.lecturer.userId,
        snapshot: {},
        snapshotHash: 'h',
        contentKey: 'k',
        createdAt: new Date(Date.UTC(2026, 11, day)),
      })),
    );
    await loop.model(Assessment).insertMany(
      rows.map(({ submissionId, source, studentRef, status, level }) => ({
        submissionId,
        assignmentId,
        source,
        studentRef,
        status,
        criteria: [
          {
            code: 'C1',
            threshold: 0.5,
            score: null,
            lecturerScore: level / 3,
            lecturerLevel: level,
            evidenceRefs: [
              { kind: 'static_rule', rule: 'r', ok: level > 0, detail: '' },
            ],
          },
        ],
        outcomes: [
          { level: 'assignment', code: 'CĐR1', attainment: 0.7, met: true },
          { level: 'course', code: 'L.O.1', attainment: 0.7, met: true },
        ],
        outcomeThreshold: 0.6,
        evidence: {},
        review: {},
        snapshotHash: 'h',
      })),
    );

    const r = await loop.call(
      seed.lecturer,
      'GET',
      `/assignments/${assignmentId}/reports/outcomes`,
    );
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      basis: { studentCount: 3, pendingCount: 0 },
      outcomeThreshold: 0.6,
      outcomes: [{ code: 'CĐR1', meanAttainment: 0.7, passRate: 1 }],
      courseOutcomes: [
        { code: 'L.O.1', description: 'Mô tả môn', meanAttainment: 0.7 },
      ],
      criteria: [
        {
          code: 'C1',
          failRate: 0.666667,
          meanScore: 0.444444,
          topIssues: [{ code: 'static_rule:r', label: 'Luật: r', count: 1 }],
        },
      ],
    });

    const bridge = await loop.call(
      seed.lecturer,
      'GET',
      `/assignments/${assignmentId}/reports/bridge`,
    );
    const row = bridge.json.rows.find(({ section }) => section === '3.2');
    expect(row.criteria).toEqual([
      {
        code: 'C1',
        title: 'Tiêu chí',
        failRate: 0.666667,
        meanScore: 0.444444,
      },
    ]);
  });

  it('bridge reads askers and the outline from real documents', async () => {
    const assignmentId = seed.assignmentB;
    await loop.model(DocumentFile).updateOne(
      { _id: seed.specB },
      {
        $set: {
          ingestSummary: {
            outline: [
              { ref: 'p1', sectionPath: ['3.2. Nhiệm vụ 2'], sectionNo: '3.2' },
            ],
          },
        },
      },
    );
    await loop.model(Criterion).insertMany([
      {
        assignmentId,
        code: 'C1',
        title: 'Tiêu chí',
        evidence: 'review',
        config: {},
        specSections: ['3.2.1'],
      },
    ]);
    const sessions = Array.from({ length: 5 }, () => ({
      _id: newId(),
      userId: newId(),
      courseId: seed.courseId,
      title: 'Phiên',
      assignmentId,
    }));
    await loop.model(ChatSession).insertMany(sessions);
    await loop.model(Message).insertMany(
      sessions.map(({ _id }) => ({
        sessionId: _id,
        type: 'assistant',
        content: 'Trả lời',
        status: 'declined_code',
      })),
    );

    const r = await loop.call(
      seed.outsider,
      'GET',
      `/assignments/${assignmentId}/reports/bridge`,
    );
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      rows: [
        {
          section: '3.2',
          title: '3.2. Nhiệm vụ 2',
          questionCount: 0,
          criteria: [{ code: 'C1', failRate: null }],
        },
      ],
      unmapped: { questionCount: 5, escalationCount: 0 },
      codeRequestCount: 5,
    });
  });

  it('the people who manage the assignment do not count as askers', async () => {
    const assignmentId = seed.assignmentA;
    const askers = [
      seed.lecturer.userId,
      seed.admin.userId,
      ...Array.from({ length: 4 }, () => newId()),
    ];
    const sessions = askers.map((userId) => ({
      _id: newId(),
      userId,
      courseId: seed.courseId,
      title: 'Phiên',
      assignmentId,
    }));
    await loop.model(ChatSession).insertMany(sessions);
    const ask = (sessionId: string) =>
      loop.model(Message).insertMany([
        {
          sessionId,
          type: 'assistant',
          content: 'Trả lời',
          status: 'declined_code',
        },
      ]);
    for (const { _id } of sessions) await ask(_id);
    const codeRequests = async () =>
      (
        await loop.call(
          seed.lecturer,
          'GET',
          `/assignments/${assignmentId}/reports/bridge`,
        )
      ).json.codeRequestCount;
    expect(await codeRequests()).toBeNull();
    const [fifth] = await loop
      .model(ChatSession)
      .insertMany([{ ...sessions[0], _id: newId(), userId: newId() }]);
    await ask(String(fifth._id));
    expect(await codeRequests()).toBe(7);
  });

  it('improvement drafts keep every field through save, edit and list', async () => {
    const path = `/assignments/${seed.assignmentA}/reports/improvement-drafts`;
    const created = await loop.model(ImprovementDraft).create({
      assignmentId: seed.assignmentA,
      createdBy: seed.lecturer.userId,
      aiText: 'Bản của AI',
      model: 'fake-answer',
      promptVersion: 'v1',
      sourceSnapshot: { rows: 1, generatedAt: new Date() },
    });
    // `model` trùng tên một hàm của Document: đọc trên tài liệu vừa tạo phải ra giá trị đã lưu.
    expect(created.model).toBe('fake-answer');
    const id = String(created._id);
    const edited = await loop.call(seed.lecturer, 'PATCH', `${path}/${id}`, {
      editedText: 'Bản sửa',
    });
    expect(edited.status).toBe(200);
    expect(edited.json).toEqual({
      id,
      assignmentId: seed.assignmentA,
      aiGenerated: true,
      status: 'edited',
      aiText: 'Bản của AI',
      editedText: 'Bản sửa',
      model: 'fake-answer',
      promptVersion: 'v1',
      traceId: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    const list = await loop.call(seed.lecturer, 'GET', path);
    expect(list.json).toEqual([edited.json]);
  });
});
