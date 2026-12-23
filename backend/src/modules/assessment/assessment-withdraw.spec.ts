import { bootAssessmentApp, Who } from '../../../test/helpers/assessment-app';
import { newId } from '../../../test/helpers/fake-model';

describe('POST /assessments/:id/withdraw', () => {
  let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;
  let submissionId: string;
  let url: string;
  let received: any;

  const readAs = async (who: Who) =>
    (await ctx.get(`/submissions/${submissionId}`, who).expect(200)).body;
  const stored = () => ctx.assessmentModel.docs[0];
  const act = (
    action: 'review' | 'release' | 'withdraw',
    { revision = stored().revision, who = ctx.lecturer } = {},
  ) => ctx.post(`${url}/${action}`, { revision }, who);
  const setLevel = (lecturerLevel: number) =>
    ctx.patch(
      url,
      {
        revision: stored().revision,
        criteria: [{ code: 'R1', lecturerLevel }],
      },
      ctx.lecturer,
    );
  const releaseNow = async () => {
    await act('review').expect(200);
    return (await act('release').expect(200)).body;
  };
  const aiValues = () =>
    stored().criteria.map(({ code, score, aiLevel, aiComment }) => ({
      code,
      score,
      aiLevel,
      aiComment,
    }));
  const expectRefused = async (
    call: ReturnType<typeof act>,
    code: string,
  ): Promise<void> => {
    const before = JSON.stringify(stored());
    const res = await call.expect(409);
    expect(res.body).toEqual({
      statusCode: 409,
      code,
      message: expect.any(String),
    });
    expect(JSON.stringify(stored())).toBe(before);
  };

  beforeEach(async () => {
    ctx = await bootAssessmentApp();
    received = (await ctx.submit('int f() { return 1; }\n').expect(201)).body;
    submissionId = received.id;
    await ctx.reportJob(submissionId);
    url = `/assessments/${(await readAs(ctx.lecturer)).assessmentId}`;
  });
  afterEach(() => ctx.close());

  it('takes the report away from the student at once', async () => {
    await releaseNow();
    expect((await readAs(ctx.student)).report.criteria).toHaveLength(3);

    const { body } = await act('withdraw').expect(200);
    expect(body).toMatchObject({
      status: 'reviewed',
      revision: 3,
      reviewedAt: expect.any(String),
      releasedAt: null,
      releases: [
        {
          number: 1,
          releasedAt: expect.any(String),
          withdrawnAt: expect.any(String),
        },
      ],
    });
    expect(stored().releasedBy).toBeNull();
    expect(received).toMatchObject({
      report: null,
      assessmentStatus: 'pending',
    });
    expect(await readAs(ctx.student)).toEqual(received);
  });

  it('releases the corrected report and keeps every release', async () => {
    const ai = aiValues();
    await setLevel(1).expect(200);
    await releaseNow();
    const first = structuredClone(stored().releases[0]);
    await act('withdraw').expect(200);

    const edited = await setLevel(3).expect(200);
    expect(edited.body.status).toBe('draft');
    await expectRefused(act('release'), 'assessment_not_reviewed');
    const again = await releaseNow();

    const view = await readAs(ctx.student);
    expect(view.report.releasedAt).toBe(again.releasedAt);
    expect(view.report.criteria[0]).toMatchObject({ code: 'R1', score: 1 });
    expect(JSON.stringify(view)).not.toContain(String(1 / 3));
    expect(JSON.stringify(view)).not.toContain('"releases"');

    const { releases } = stored();
    expect(releases.map(({ number }) => number)).toEqual([1, 2]);
    expect(releases[0]).toEqual({
      ...first,
      withdrawnAt: expect.any(Date),
      withdrawnBy: ctx.lecturer.userId,
    });
    expect(releases[0].criteria[0].lecturerLevel).toBe(1);
    expect(releases[1]).toMatchObject({
      withdrawnAt: null,
      withdrawnBy: null,
    });
    expect(releases[1].criteria[0].lecturerLevel).toBe(3);

    expect(again.releases).toEqual([
      {
        number: 1,
        releasedAt: first.releasedAt.toISOString(),
        withdrawnAt: releases[0].withdrawnAt.toISOString(),
      },
      { number: 2, releasedAt: again.releasedAt, withdrawnAt: null },
    ]);
    expect(aiValues()).toEqual(ai);
  });

  it('can release again without an edit', async () => {
    await releaseNow();
    await act('withdraw').expect(200);
    const { body } = await act('release').expect(200);
    expect(body.releases).toHaveLength(2);
    await act('withdraw').expect(200);
    expect(
      stored().releases.map(({ withdrawnAt }) => withdrawnAt instanceof Date),
    ).toEqual([true, true]);
  });

  it('is refused before a release', async () => {
    await expectRefused(act('withdraw'), 'assessment_not_released');
    await act('review').expect(200);
    await expectRefused(act('withdraw'), 'assessment_not_released');
  });

  it('is refused for an old revision, and the student keeps the report', async () => {
    await releaseNow();
    await expectRefused(
      act('withdraw', { revision: 1 }),
      'assessment_conflict',
    );
    expect((await readAs(ctx.student)).report).not.toBeNull();
    await ctx.post(`${url}/withdraw`, {}, ctx.lecturer).expect(400);
  });

  it('is the only way to edit a released assessment', async () => {
    await releaseNow();
    await expectRefused(setLevel(3), 'assessment_released');
    await act('withdraw').expect(200);
    await setLevel(3).expect(200);
  });

  it('answers the 404 of an unknown id to everyone who does not manage the assignment', async () => {
    await releaseNow();
    const unknown = await ctx
      .post(`/assessments/${newId()}/withdraw`, { revision: 2 }, ctx.lecturer)
      .expect(404);
    expect(unknown.body.message).toBe('Assessment not found');
    for (const who of [ctx.student, ctx.otherLecturer, ctx.demoted]) {
      const res = await act('withdraw', { who }).expect(404);
      expect(res.body).toEqual(unknown.body);
    }
    expect(stored().status).toBe('released');
  });
});
