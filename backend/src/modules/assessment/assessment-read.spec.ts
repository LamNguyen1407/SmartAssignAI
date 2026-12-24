import { Logger } from '@nestjs/common';
import {
  bootAssessmentApp,
  submissionSeed,
  Who,
} from '../../../test/helpers/assessment-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';
import { newId } from '../../../test/helpers/fake-model';

const VIEW = readContractJson('browser-contract/assessment-view-draft.json');
const LIST = readContractJson(
  'browser-contract/submission-list-assessment.json',
);
const SELF_CHECK_VIEW = readContractJson(
  'browser-contract/submission-view-done.json',
);
const SELF_CHECK_LIST = readContractJson(
  'browser-contract/submission-list.json',
);

const CODE_A = 'int f() { return 1; }\n';
const CODE_B = 'int f() { return 2; }\n';
const HIDDEN = [
  'hidden-io',
  'broken-line',
  'no-sessions',
  'peak-crossing',
  'plate-spaces',
  'verdict',
];
const SUCCEEDED = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);
const FAILED = {
  status: 'failed',
  stage: 'tests',
  result: null,
  error: {
    code: 'invalid_test_group',
    message: 'nhom-bi-mat: thiếu file expected',
  },
};
const atStage = (status: string, stage: string) => ({
  status,
  stage,
  result: null,
});

describe('Reading assessments', () => {
  let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;

  const boot = async (...args: Parameters<typeof bootAssessmentApp>) => {
    ctx = await bootAssessmentApp(...args);
  };
  const getSubmission = (id: string, who: Who) =>
    ctx.get(`/submissions/${id}`, who);
  const itemOf = async (id: string, who: Who, query?: string) =>
    (await ctx.list(who, query).expect(200)).body.find(
      (item: any) => item.id === id,
    );
  const idsOf = async (who: Who, query?: string): Promise<string[]> =>
    (await ctx.list(who, query).expect(200)).body.map((item: any) => item.id);
  // Bài đã nộp và chấm xong; trả id bài nộp và id bản đánh giá.
  const finished = async (content = CODE_A) => {
    const { id } = (await ctx.submit(content).expect(201)).body;
    await ctx.reportJob(id);
    const { body } = await getSubmission(id, ctx.lecturer).expect(200);
    return { id: id as string, assessmentId: body.assessmentId as string };
  };

  beforeEach(() => {
    for (const level of ['error', 'warn'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
  });
  afterEach(async () => {
    await ctx.close();
    jest.restoreAllMocks();
  });

  describe('before the release', () => {
    it('student body does not depend on progress', async () => {
      await boot();
      const received = (await ctx.submit(CODE_A).expect(201)).body;
      expect(received).toMatchObject({
        status: 'queued',
        stage: null,
        error: null,
        checkResult: null,
        isLatest: true,
        assessmentId: null,
        assessmentStatus: 'pending',
        report: null,
        updatedAt: received.createdAt,
      });
      const listed = await itemOf(received.id, ctx.student);
      expect(listed).toMatchObject({
        status: 'queued',
        stage: null,
        errorCode: null,
        summary: null,
        assessmentStatus: 'pending',
        studentLabel: null,
        assessmentId: null,
        outcomeSummary: null,
      });

      const expectReceived = async () => {
        const { body } = await getSubmission(received.id, ctx.student);
        expect(body).toEqual(received);
        expect(await itemOf(received.id, ctx.student)).toEqual(listed);
      };
      for (const [status, stage] of [
        ['queued', 'queued'],
        ['running', 'compile'],
        ['running', 'tests'],
        ['running', 'static'],
        ['queued', 'review'],
        ['running', 'review'],
        ['running', 'aggregate'],
      ]) {
        await ctx.reportJob(received.id, atStage(status, stage));
        await expectReceived();
        const { body } = await getSubmission(received.id, ctx.lecturer);
        expect(body).toMatchObject({ status, stage, assessmentStatus: null });
      }
      await ctx.reportJob(received.id);
      await expectReceived();

      const second = (await ctx.submit(CODE_B).expect(201)).body;
      await ctx.reportJob(second.id, FAILED);
      const { body } = await getSubmission(second.id, ctx.student);
      expect(body).toEqual({
        ...received,
        id: second.id,
        createdAt: second.createdAt,
        updatedAt: second.createdAt,
        files: second.files,
      });
    });

    it('shows the student no result, not even the names of hidden cases', async () => {
      await boot();
      const { id } = await finished();
      const view = await getSubmission(id, ctx.student).expect(200);
      expect(view.body).toMatchObject({
        assessmentStatus: 'pending',
        report: null,
        checkResult: null,
      });
      const list = await ctx.list(ctx.student).expect(200);
      expect(list.body).toHaveLength(1);
      for (const word of HIDDEN) {
        expect(view.text).not.toContain(word);
        expect(list.text).not.toContain(word);
      }
    });

    it('shows a failed job to the lecturer only', async () => {
      await boot();
      const { id } = (await ctx.submit(CODE_A).expect(201)).body;
      await ctx.reportJob(id, FAILED);
      const view = await getSubmission(id, ctx.student).expect(200);
      const list = await ctx.list(ctx.student).expect(200);
      expect(view.body).toMatchObject({
        error: null,
        assessmentStatus: 'pending',
      });
      expect(list.body[0]).toMatchObject({
        errorCode: null,
        assessmentStatus: 'pending',
      });
      for (const text of [view.text, list.text]) {
        expect(text).not.toContain('nhom-bi-mat');
        expect(text).not.toContain('invalid_test_group');
      }

      const { body } = await getSubmission(id, ctx.lecturer).expect(200);
      expect(body).toMatchObject({
        status: 'failed',
        stage: 'tests',
        error: FAILED.error,
        assessmentId: null,
        assessmentStatus: null,
      });
      expect(await itemOf(id, ctx.lecturer)).toMatchObject({
        status: 'failed',
        errorCode: 'invalid_test_group',
        outcomeSummary: null,
        summary: null,
      });
    });
  });

  describe('for the lecturer', () => {
    it('matches browser-contract/assessment-view-draft.json', async () => {
      const submissionId = newId();
      await boot({
        submissions: ({ student }) => [
          submissionSeed({ _id: submissionId, uploadedBy: student.userId }),
        ],
      });
      await ctx.reportJob(submissionId);
      const { body: submission } = await getSubmission(
        submissionId,
        ctx.lecturer,
      ).expect(200);
      expect(submission).toMatchObject({
        status: 'done',
        stage: 'done',
        checkResult: null,
        assessmentStatus: 'draft',
      });
      for (const who of [ctx.lecturer, ctx.admin]) {
        const { body } = await ctx
          .get(`/assessments/${submission.assessmentId}`, who)
          .expect(200);
        expect(body).toMatchObject({
          id: submission.assessmentId,
          submissionId,
          assignmentId: ctx.assignmentId,
          createdAt: expect.stringMatching(/^\d{4}-.*Z$/),
        });
        expect({
          ...body,
          id: VIEW.id,
          submissionId: VIEW.submissionId,
          assignmentId: VIEW.assignmentId,
          createdAt: VIEW.createdAt,
        }).toEqual(VIEW);
      }
    });

    it.each([
      { status: 'done', reason: null, linesSent: 341, linesTotal: 582 },
      {
        status: 'skipped',
        reason: 'no_room_for_code',
        linesSent: 0,
        linesTotal: 194,
      },
    ])('passes the review on unchanged: %j', async (fields) => {
      await boot();
      const review = { ...SUCCEEDED.result.review, ...fields };
      const { id } = (await ctx.submit(CODE_A).expect(201)).body;
      await ctx.reportJob(id, { result: { ...SUCCEEDED.result, review } });
      const { body } = await getSubmission(id, ctx.lecturer).expect(200);
      const view = await ctx.get(
        `/assessments/${body.assessmentId}`,
        ctx.lecturer,
      );
      expect(view.body.review).toEqual(review);
    });

    it('matches browser-contract/submission-list-assessment.json', async () => {
      const submissionId = newId();
      await boot({
        submissions: ({ student }) => [
          submissionSeed({ _id: submissionId, uploadedBy: student.userId }),
        ],
      });
      await ctx.reportJob(submissionId);
      const { body } = await ctx.list(ctx.lecturer).expect(200);
      expect(body).toHaveLength(1);
      expect(body[0].assessmentId).toMatch(/^[0-9a-f]{24}$/);
      expect([
        { ...body[0], id: LIST[0].id, assessmentId: LIST[0].assessmentId },
      ]).toEqual(LIST);
    });

    it('creates one assessment however often the job is read', async () => {
      await boot();
      const { id } = await finished();
      await getSubmission(id, ctx.student);
      await ctx.list(ctx.lecturer);
      expect(ctx.assessmentModel.docs).toHaveLength(1);
      const [stored] = ctx.submissionModel.docs;
      expect(stored).toMatchObject({ status: 'done', checkResult: null });
      expect(JSON.stringify(stored)).not.toContain('plate-spaces');
    });

    it('creates the assessment on the next read when a write failed', async () => {
      await boot();
      const { id } = (await ctx.submit(CODE_A).expect(201)).body;
      await ctx.reportJob(id);
      ctx.assessmentModel.updateOne.mockImplementationOnce(() => ({
        exec: () => Promise.reject(new Error('mongo down')),
      }));
      await getSubmission(id, ctx.lecturer).expect(500);
      expect(ctx.submissionModel.docs[0].status).not.toBe('done');
      const { body } = await getSubmission(id, ctx.lecturer).expect(200);
      expect(body).toMatchObject({ status: 'done', assessmentStatus: 'draft' });
    });

    // Mongo tự thử lại phần lớn upsert trùng khoá, nên ca đua thật hiếm khi gặp lỗi này.
    it('takes a duplicate key as created by a parallel read', async () => {
      await boot();
      const { id } = (await ctx.submit(CODE_A).expect(201)).body;
      await ctx.reportJob(id);
      ctx.assessmentModel.updateOne.mockImplementationOnce(() => ({
        exec: () => Promise.reject(Object.assign(new Error(), { code: 11000 })),
      }));
      const { body } = await getSubmission(id, ctx.lecturer).expect(200);
      expect(body.status).toBe('done');
    });

    it('answers the same 404 on /assessments/:id to everyone who does not manage the assignment', async () => {
      await boot();
      const { assessmentId } = await finished();
      const unknown = await ctx
        .get(`/assessments/${newId()}`, ctx.lecturer)
        .expect(404);
      for (const who of [ctx.student, ctx.otherLecturer, ctx.demoted]) {
        const res = await ctx
          .get(`/assessments/${assessmentId}`, who)
          .expect(404);
        expect(res.body).toEqual(unknown.body);
      }
      const malformed = await ctx
        .get('/assessments/x', ctx.lecturer)
        .expect(404);
      expect(malformed.body).toEqual(unknown.body);
    });
  });

  describe('list', () => {
    const bulk = (n: number, fields: object = {}) =>
      submissionSeed({
        source: 'bulk',
        studentRef: `bulk-${n}`,
        studentLabel: `Bài ${n}`,
        status: 'done',
        stage: 'done',
        createdAt: new Date(Date.UTC(2026, 11, 25, 0, n)),
        ...fields,
      });

    it('marks only the newest submission of a student as latest', async () => {
      await boot();
      const first = await finished(CODE_A);
      const second = await finished(CODE_B);
      for (const who of [ctx.student, ctx.lecturer]) {
        const { body } = await ctx.list(who).expect(200);
        expect(body.map((item: any) => [item.id, item.isLatest])).toEqual([
          [second.id, true],
          [first.id, false],
        ]);
        expect(
          (await getSubmission(first.id, who).expect(200)).body.isLatest,
        ).toBe(false);
        expect(
          (await getSubmission(second.id, who).expect(200)).body.isLatest,
        ).toBe(true);
      }
      expect(await idsOf(ctx.lecturer, '&latestOnly=true')).toEqual([
        second.id,
      ]);
    });

    it('filters by source, and by latest before it applies the limit', async () => {
      const older = [1, 2].map((n) => bulk(n, { studentRef: 'bulk-9' }));
      const newest = bulk(9);
      const single = bulk(0);
      await boot({
        submissions: ({ lecturer, student }) => [
          submissionSeed({ uploadedBy: student.userId, status: 'done' }),
          ...[single, ...older, newest].map((doc) => ({
            ...doc,
            uploadedBy: lecturer.userId,
          })),
        ],
      });
      const bulkIds = [newest, older[1], older[0], single].map((d) => d._id);
      expect(await idsOf(ctx.lecturer)).toHaveLength(5);
      expect(await idsOf(ctx.lecturer, '&source=bulk')).toEqual(bulkIds);
      expect(await idsOf(ctx.lecturer, '&source=student')).toHaveLength(1);
      expect(
        await idsOf(ctx.lecturer, '&source=bulk&latestOnly=true&limit=2'),
      ).toEqual([newest._id, single._id]);
      expect(await idsOf(ctx.lecturer, '&limit=2')).toEqual(
        bulkIds.slice(0, 2),
      );
    });

    it('returns 50 by default, up to 500 to a manager and 50 to a student', async () => {
      await boot({
        submissions: ({ lecturer, student }) => [
          ...Array.from({ length: 60 }, (_, n) =>
            bulk(n, { uploadedBy: lecturer.userId }),
          ),
          ...Array.from({ length: 60 }, () =>
            submissionSeed({ uploadedBy: student.userId, status: 'done' }),
          ),
        ],
      });
      expect(await idsOf(ctx.lecturer)).toHaveLength(50);
      expect(await idsOf(ctx.lecturer, '&limit=500')).toHaveLength(120);
      expect(await idsOf(ctx.student, '&limit=500')).toHaveLength(50);
    });

    it.each(['limit=0', 'limit=501', 'limit=x', 'source=x', 'latestOnly=1'])(
      'answers 400 for %s',
      async (query) => {
        await boot();
        await ctx.list(ctx.lecturer, `&${query}`).expect(400);
      },
    );
  });

  it('self_check view keeps the M4 keys', async () => {
    await boot({
      submissions: ({ student }) => {
        const base = {
          mode: 'self_check',
          uploadedBy: student.userId,
          files: SELF_CHECK_VIEW.files,
          snapshot: { mode: 'self_check' },
        };
        return [
          submissionSeed({
            ...base,
            _id: SELF_CHECK_VIEW.id,
            status: 'done',
            stage: 'done',
            checkResult: SELF_CHECK_VIEW.checkResult,
            createdAt: new Date(SELF_CHECK_VIEW.createdAt),
            updatedAt: new Date(SELF_CHECK_VIEW.updatedAt),
          }),
          submissionSeed({
            ...base,
            _id: SELF_CHECK_LIST[0].id,
            status: 'failed',
            stage: 'rules',
            error: { code: SELF_CHECK_LIST[0].errorCode, message: 'x' },
            createdAt: new Date(SELF_CHECK_LIST[0].createdAt),
          }),
        ];
      },
    });
    for (const who of [ctx.student, ctx.lecturer]) {
      const view = await getSubmission(SELF_CHECK_VIEW.id, who).expect(200);
      expect(view.body).toEqual(SELF_CHECK_VIEW);
      const list = await ctx
        .get(
          `/assignments/${ctx.assignmentId}/submissions?mode=self_check`,
          who,
        )
        .expect(200);
      expect(list.body).toEqual(SELF_CHECK_LIST);
    }
  });

  describe('access', () => {
    it('answers 404 to another student for the submission and its files', async () => {
      await boot();
      const { id } = await finished();
      for (const who of [ctx.other, ctx.otherLecturer]) {
        await getSubmission(id, who).expect(404);
        await ctx.get(`/submissions/${id}/files/0`, who).expect(404);
      }
    });

    it('treats a demoted lecturer as a student', async () => {
      const bulkId = newId();
      await boot({
        submissions: ({ demoted }) => [
          submissionSeed({
            _id: bulkId,
            source: 'bulk',
            studentLabel: 'Bài 1',
            uploadedBy: demoted.userId,
            status: 'done',
          }),
        ],
      });
      const { id } = await finished();
      for (const query of ['', '&mine=true', '&source=bulk']) {
        expect(await idsOf(ctx.demoted, query)).toEqual([]);
      }
      for (const submissionId of [bulkId, id]) {
        await getSubmission(submissionId, ctx.demoted).expect(404);
        await ctx
          .get(`/submissions/${submissionId}/files/0`, ctx.demoted)
          .expect(404);
      }
      await getSubmission(bulkId, ctx.lecturer).expect(200);

      const own = (await ctx.submit(CODE_B, ctx.demoted).expect(201)).body;
      const { body } = await ctx.list(ctx.demoted).expect(200);
      expect(body.map((item: any) => [item.id, item.studentLabel])).toEqual([
        [own.id, null],
      ]);
    });
  });

  describe('GET /submissions/:id/files/:index', () => {
    it('gives the file to its author and to the managers', async () => {
      await boot();
      const { id } = await finished('// Đề bài\nint a;\n');
      for (const who of [ctx.student, ctx.lecturer, ctx.admin]) {
        const { body } = await ctx
          .get(`/submissions/${id}/files/0`, who)
          .expect(200);
        expect(body).toEqual({
          name: 'charging.cpp',
          content: '// Đề bài\nint a;\n',
        });
      }
    });

    it('answers 404 for an index or a file that does not exist', async () => {
      await boot();
      const { id } = await finished();
      for (const index of ['1', '-1', 'x', '0.5']) {
        await ctx
          .get(`/submissions/${id}/files/${index}`, ctx.lecturer)
          .expect(404);
      }
      ctx.storage.files.clear();
      await ctx.get(`/submissions/${id}/files/0`, ctx.lecturer).expect(404);
    });

    it('answers 413 for a file over the limit without reading it', async () => {
      await boot({}, { submissionViewMaxBytes: CODE_A.length - 1 });
      const { id } = await finished(CODE_A);
      const read = jest.spyOn(ctx.storage, 'read');
      const { body } = await ctx
        .get(`/submissions/${id}/files/0`, ctx.lecturer)
        .expect(413);
      expect(body).toEqual({
        statusCode: 413,
        code: 'file_too_large',
        message: expect.any(String),
      });
      expect(read).not.toHaveBeenCalled();
    });

    it('replaces bytes that are not UTF-8', async () => {
      await boot();
      const { id } = await finished();
      const [key] = ctx.storage.files.keys();
      ctx.storage.files.set(key, Buffer.from([0x61, 0xff, 0x62]));
      const { body } = await ctx
        .get(`/submissions/${id}/files/0`, ctx.student)
        .expect(200);
      expect(body.content).toBe('a\uFFFDb');
    });
  });
});
