import { bootAssessmentApp } from '../../../test/helpers/assessment-app';
import { readContractJson } from '../../../test/helpers/contract-fixtures';

const RELEASED = readContractJson(
  'browser-contract/submission-view-released.json',
);
const CODE = 'int f() { return 1; }\n';

describe('From a submission to a released report', () => {
  let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;
  let submissionId: string;
  let url: string;
  let received: any;

  const read = async (who = ctx.student) =>
    (await ctx.get(`/submissions/${submissionId}`, who).expect(200)).body;
  const act = async (action: string, revision: number) =>
    (await ctx.post(`${url}/${action}`, { revision }, ctx.lecturer).expect(200))
      .body;

  // Nộp, chấm xong, giảng viên mở bài: có bản đánh giá ở `draft`.
  beforeEach(async () => {
    ctx = await bootAssessmentApp();
    received = (await ctx.submit(CODE).expect(201)).body;
    submissionId = received.id;
    await ctx.reportJob(submissionId);
    url = `/assessments/${(await read(ctx.lecturer)).assessmentId}`;
  });
  afterEach(() => ctx.close());

  it('gives the student browser-contract/submission-view-released.json only after the release', async () => {
    expect(await read()).toEqual(received);
    await act('review', 0);
    expect(await read()).toEqual(received);
    expect(received).toMatchObject({
      report: null,
      assessmentStatus: 'pending',
    });
    const { releasedAt } = await act('release', 1);

    const body = await read();
    expect(body.updatedAt).toBe(body.createdAt);
    expect(body.createdAt).toBe(received.createdAt);
    expect(body.report.releasedAt).toBe(releasedAt);
    expect(body.files).toEqual(received.files);
    expect({
      ...body,
      id: RELEASED.id,
      assignmentId: RELEASED.assignmentId,
      createdAt: RELEASED.createdAt,
      updatedAt: RELEASED.updatedAt,
      // Kích thước và mã băm là của file test này nộp.
      files: RELEASED.files,
      report: { ...body.report, releasedAt: RELEASED.report.releasedAt },
    }).toEqual(RELEASED);

    const { body: list } = await ctx.list(ctx.student).expect(200);
    expect(list).toEqual([
      expect.objectContaining({
        status: 'done',
        stage: null,
        assessmentStatus: 'released',
        assessmentId: null,
        studentLabel: null,
        summary: null,
        outcomeSummary: null,
      }),
    ]);
  });

  it('shows the scores of the lecturer', async () => {
    const edited = (
      await ctx
        .patch(
          url,
          {
            revision: 0,
            criteria: [
              { code: 'T1', lecturerScore: 0.25 },
              { code: 'R1', lecturerLevel: 3, aiCommentFlag: 'wrong' },
            ],
          },
          ctx.lecturer,
        )
        .expect(200)
    ).body;
    expect((await read()).report).toBeNull();
    await act('review', 1);
    await act('release', 2);

    const view = await read();
    const { report } = view;
    const { body: list } = await ctx.list(ctx.student).expect(200);
    for (const seen of [view, list]) {
      expect(JSON.stringify(seen)).not.toMatch(/lastEdited|reviewed/);
    }
    expect(report.outcomes).toEqual(edited.outcomes);
    expect(
      report.criteria.map(({ code, score, passed, comment }) => [
        code,
        score,
        passed,
        comment,
      ]),
    ).toEqual([
      ['R1', 1, true, null],
      ['S1', 1, true, null],
      ['T1', 0.25, false, null],
    ]);
  });

  it('shows the manager the report exactly as the student gets it', async () => {
    expect((await read(ctx.lecturer)).report).toBeNull();
    await act('review', 0);
    await act('release', 1);
    const view = await read(ctx.lecturer);
    expect(view).toMatchObject({
      assessmentStatus: 'released',
      status: 'done',
      stage: 'done',
      checkResult: null,
    });
    expect(view.report.criteria).toHaveLength(3);
    expect(view.report).toEqual((await read()).report);
  });

  it('answers a repeated submission of the released content with the report', async () => {
    await act('review', 0);
    await act('release', 1);
    const { body } = await ctx.submit(CODE).expect(200);
    expect(body.report.criteria).toHaveLength(3);
    expect(body).toEqual({ ...(await read()), reused: true });
  });
});
