import {
  bootAssessmentApp,
  submissionSeed,
  Who,
} from '../../../test/helpers/assessment-app';
import { newId } from '../../../test/helpers/fake-model';

const criterion = (code: string, fields: object) => ({
  code,
  title: `Tiêu chí ${code}`,
  evidence: 'tests',
  weight: 1,
  threshold: 0.5,
  outcomeCodes: ['O1'],
  levels: [],
  score: null,
  passed: null,
  aiLevel: null,
  aiComment: null,
  evidenceRefs: [],
  lecturerScore: null,
  lecturerLevel: null,
  lecturerComment: null,
  aiCommentFlag: null,
  ...fields,
});
const outcomeDef = (code: string, courseOutcomeCodes: string[]) => ({
  code,
  description: `Mô tả ${code}`,
  courseOutcomeCodes,
});

// O1 là ca V1 của H5: A (w2, 1.0), B (w1, 0.4). O2 chỉ có R1 mức 2.
const SUBMISSION_ID = newId();
const assessmentSeed = (fields: object = {}) => ({
  _id: newId(),
  submissionId: SUBMISSION_ID,
  assignmentId: submissionSeed({}).assignmentId,
  source: 'student',
  studentRef: 'ref',
  status: 'draft',
  revision: 0,
  criteria: [
    criterion('A', { weight: 2, score: 1, passed: true }),
    criterion('B', { score: 0.4, passed: false }),
    criterion('R1', {
      evidence: 'review',
      outcomeCodes: ['O2'],
      levels: ['0', '1', '2', '3'],
      score: 2 / 3,
      passed: true,
      aiLevel: 2,
      aiComment: 'Nhận xét của AI',
    }),
  ],
  outcomeDefs: [outcomeDef('O1', ['L.O.1']), outcomeDef('O2', [])],
  outcomes: [
    ['assignment', 'O1', 0.8],
    ['assignment', 'O2', 2 / 3],
    ['course', 'L.O.1', 0.8],
  ].map(([level, code, attainment]) => ({
    level,
    code,
    description: `Mô tả ${code}`,
    attainment,
    met: true,
  })),
  outcomeThreshold: 0.6,
  suggestions: [
    { aiText: 'Gợi ý 1', lecturerText: null, hidden: false },
    { aiText: 'Gợi ý 2', lecturerText: null, hidden: false },
  ],
  evidence: { summary: null },
  review: { status: 'done' },
  lastEditedBy: null,
  lastEditedAt: null,
  reviewedBy: null,
  reviewedAt: null,
  releasedBy: null,
  releasedAt: null,
  releases: [],
  createdAt: new Date('2026-12-24T08:00:42Z'),
  ...fields,
});

describe('Reviewing assessments', () => {
  let ctx: Awaited<ReturnType<typeof bootAssessmentApp>>;
  let url: string;

  const boot = async (fields: object = {}) => {
    const seed = assessmentSeed(fields);
    url = `/assessments/${seed._id}`;
    ctx = await bootAssessmentApp({
      submissions: ({ student }) => [
        submissionSeed({
          _id: SUBMISSION_ID,
          uploadedBy: student.userId,
          status: 'done',
        }),
      ],
      assessments: [seed],
    });
  };
  const patch = (body: object, who: Who = ctx.lecturer) =>
    ctx.patch(url, { revision: stored().revision, ...body }, who);
  const act = (
    action: 'review' | 'release' | 'withdraw',
    revision = stored().revision,
    who: Who = ctx.lecturer,
  ) => ctx.post(`${url}/${action}`, { revision }, who);
  const stored = () => ctx.assessmentModel.docs[0];
  // Bản ghi đổi ngay trước lần ghi sắp tới: người gọi đã đọc bản cũ.
  const changeBeforeWrite = (change: object) => {
    const write = ctx.assessmentModel.findOneAndUpdate;
    const original = write.getMockImplementation();
    write.mockImplementationOnce((...args: unknown[]) => {
      ctx.assessmentModel.docs[0] = { ...stored(), ...change };
      return original(...args);
    });
  };
  const find = (body: any, code: string) =>
    body.criteria.find((c: any) => c.code === code);
  const expectRefused = async (
    call: ReturnType<typeof patch>,
    statusCode: number,
    code: string,
  ) => {
    const before = JSON.stringify(stored());
    const res = await call.expect(statusCode);
    expect(res.body).toEqual({ statusCode, code, message: expect.any(String) });
    expect(JSON.stringify(stored())).toBe(before);
  };

  afterEach(() => ctx.close());

  describe('PATCH /assessments/:id', () => {
    it('keeps the AI score next to the edited one and recomputes the outcomes', async () => {
      await boot();
      const { body } = await patch({
        criteria: [{ code: 'B', lecturerScore: 0.1 }],
      }).expect(200);
      expect(find(body, 'B')).toMatchObject({
        score: 0.4,
        lecturerScore: 0.1,
        effectiveScore: 0.1,
        effectivePassed: false,
      });
      // V2: O1 = 0.7.
      expect(body.outcomes).toEqual([
        {
          level: 'assignment',
          code: 'O1',
          description: 'Mô tả O1',
          attainment: expect.closeTo(0.7, 9),
          met: true,
        },
        expect.objectContaining({ code: 'O2' }),
        {
          level: 'course',
          code: 'L.O.1',
          description: 'Mô tả L.O.1',
          attainment: expect.closeTo(0.7, 9),
          met: true,
        },
      ]);
      expect(body.revision).toBe(1);
      expect(stored().outcomes).toEqual(body.outcomes);
    });

    it('returns to the AI score when the edit is removed', async () => {
      await boot();
      await patch({ criteria: [{ code: 'B', lecturerScore: 0.1 }] });
      const { body } = await patch({
        criteria: [{ code: 'B', lecturerScore: null }],
      }).expect(200);
      expect(find(body, 'B')).toMatchObject({
        lecturerScore: null,
        effectiveScore: 0.4,
      });
      expect(body.outcomes[0].attainment).toBeCloseTo(0.8, 9);
    });

    it('turns a level into a score, and clears both with null', async () => {
      await boot();
      const set = await patch({
        criteria: [{ code: 'R1', lecturerLevel: 3 }],
      }).expect(200);
      expect(find(set.body, 'R1')).toMatchObject({
        aiLevel: 2,
        lecturerLevel: 3,
        lecturerScore: 1,
        effectiveScore: 1,
      });
      expect(set.body.outcomes[1].attainment).toBe(1);
      const cleared = await patch({
        criteria: [{ code: 'R1', lecturerLevel: null }],
      }).expect(200);
      expect(find(cleared.body, 'R1')).toMatchObject({
        lecturerLevel: null,
        lecturerScore: null,
        effectiveScore: 2 / 3,
      });
    });

    it('stores comments, flags and suggestions without touching the AI text', async () => {
      await boot();
      const { body } = await patch({
        criteria: [
          {
            code: 'R1',
            aiCommentFlag: 'wrong',
            lecturerComment: 'Tách hàm tốt',
          },
        ],
        suggestions: [
          { index: 0, hidden: true },
          { index: 1, lecturerText: 'Gợi ý của giảng viên' },
        ],
      }).expect(200);
      expect(find(body, 'R1')).toMatchObject({
        aiComment: 'Nhận xét của AI',
        aiCommentFlag: 'wrong',
        lecturerComment: 'Tách hàm tốt',
        lecturerLevel: null,
      });
      expect(body.suggestions).toEqual([
        { aiText: 'Gợi ý 1', lecturerText: null, hidden: true },
        {
          aiText: 'Gợi ý 2',
          lecturerText: 'Gợi ý của giảng viên',
          hidden: false,
        },
      ]);
      // Field không gửi thì giữ nguyên.
      const next = await patch({
        criteria: [{ code: 'R1', aiCommentFlag: null }],
      }).expect(200);
      expect(find(next.body, 'R1')).toMatchObject({
        aiCommentFlag: null,
        lecturerComment: 'Tách hàm tốt',
      });
      expect(next.body.suggestions).toEqual(body.suggestions);
    });

    it.each([{ lecturerText: 'Gợi ý của giảng viên' }, { hidden: true }])(
      'stores an edit of only a suggestion: %j',
      async (change) => {
        await boot();
        const { body } = await patch({
          suggestions: [{ index: 1, ...change }],
        }).expect(200);
        expect(body.revision).toBe(1);
        expect(stored().suggestions).toEqual([
          { aiText: 'Gợi ý 1', lecturerText: null, hidden: false },
          {
            aiText: 'Gợi ý 2',
            lecturerText: null,
            hidden: false,
            ...change,
          },
        ]);
      },
    );

    it.each<[string, object]>([
      ['unknown_criterion', { criteria: [{ code: 'X', lecturerScore: 1 }] }],
      ['unknown_suggestion', { suggestions: [{ index: 2, hidden: true }] }],
      ['level_not_allowed', { criteria: [{ code: 'A', lecturerLevel: 1 }] }],
      ['invalid_score', { criteria: [{ code: 'A', lecturerScore: 1.5 }] }],
      ['invalid_score', { criteria: [{ code: 'A', lecturerScore: -0.1 }] }],
      ['invalid_score', { criteria: [{ code: 'R1', lecturerScore: 0.5 }] }],
    ])('answers %s to %j and stores nothing', async (code, body) => {
      await boot();
      const valid = [{ code: 'B', lecturerScore: 0.9 }];
      const { criteria = [] } = body as { criteria?: object[] };
      await expectRefused(
        patch({ ...body, criteria: [...valid, ...criteria] }),
        400,
        code,
      );
    });

    it.each<[string, object]>([
      ['no revision', { revision: undefined }],
      ['a level of 4', { criteria: [{ code: 'R1', lecturerLevel: 4 }] }],
      ['a text score', { criteria: [{ code: 'A', lecturerScore: '1' }] }],
      ['an unknown flag', { criteria: [{ code: 'A', aiCommentFlag: 'x' }] }],
      [
        'a long comment',
        { criteria: [{ code: 'A', lecturerComment: 'x'.repeat(2001) }] },
      ],
      [
        'a long suggestion',
        { suggestions: [{ index: 0, lecturerText: 'x'.repeat(1001) }] },
      ],
      ['hidden null', { suggestions: [{ index: 0, hidden: null }] }],
      ['a criterion that is not an object', { criteria: ['A'] }],
    ])('answers 400 to %s', async (_, body) => {
      await boot();
      await patch(body).expect(400);
      expect(stored().revision).toBe(0);
    });

    it('refuses the second edit made on the same revision', async () => {
      await boot();
      await patch({
        revision: 0,
        criteria: [{ code: 'B', lecturerScore: 0.1 }],
      }).expect(200);
      await expectRefused(
        patch({ revision: 0, criteria: [{ code: 'B', lecturerScore: 1 }] }),
        409,
        'assessment_conflict',
      );
      expect(find(stored(), 'B').lecturerScore).toBe(0.1);
    });

    it.each([
      ['assessment_conflict', { revision: 1 }],
      ['assessment_released', { revision: 1, status: 'released' }],
    ])(
      'answers %s when the record changes between read and write',
      async (code, change) => {
        await boot();
        changeBeforeWrite(change);
        const { body } = await patch({
          revision: 0,
          criteria: [{ code: 'B', lecturerScore: 1 }],
        }).expect(409);
        expect(body.code).toBe(code);
        expect(find(stored(), 'B').lecturerScore).toBeNull();
      },
    );

    it('checks the revision before the content of the edit', async () => {
      await boot({ revision: 1 });
      for (const edit of [
        { criteria: [{ code: 'X', lecturerScore: 1 }] },
        { suggestions: [{ index: 9, hidden: true }] },
        {},
      ]) {
        await expectRefused(
          patch({ revision: 0, ...edit }),
          409,
          'assessment_conflict',
        );
      }
    });

    it.each<[string, object]>([
      ['nothing', {}],
      ['empty lists', { criteria: [], suggestions: [] }],
      [
        'the values it already has',
        {
          criteria: [{ code: 'B', lecturerScore: 0.3, lecturerComment: null }],
          suggestions: [{ index: 0, hidden: false }],
        },
      ],
    ])('leaves a reviewed assessment as it is for %s', async (_, body) => {
      await boot();
      await patch({ criteria: [{ code: 'B', lecturerScore: 0.3 }] });
      const reviewed = await act('review').expect(200);
      const before = JSON.stringify(stored());
      expect((await patch(body).expect(200)).body).toEqual(reviewed.body);
      expect(JSON.stringify(stored())).toBe(before);
    });

    it('records who edited last and when, also after another lecturer reviews', async () => {
      await boot();
      const edited = await patch({
        criteria: [{ code: 'B', lecturerScore: 0.1 }],
      }).expect(200);
      expect(edited.body).toMatchObject({
        lastEditedBy: ctx.lecturer.userId,
        lastEditedAt: expect.stringMatching(/^\d{4}-.*Z$/),
      });
      const { lastEditedBy, lastEditedAt } = edited.body;
      const reviewed = await act('review', 1, ctx.admin).expect(200);
      expect(reviewed.body).toMatchObject({ lastEditedBy, lastEditedAt });
      expect(stored()).toMatchObject({
        lastEditedBy: ctx.lecturer.userId,
        reviewedBy: ctx.admin.userId,
      });
      const again = await patch(
        { criteria: [{ code: 'B', lecturerScore: 0.2 }] },
        ctx.admin,
      ).expect(200);
      expect(again.body.lastEditedBy).toBe(ctx.admin.userId);
    });

    it('sends a reviewed assessment back to draft', async () => {
      await boot();
      await act('review').expect(200);
      const { body } = await patch({
        criteria: [{ code: 'B', lecturerScore: 0.1 }],
      }).expect(200);
      expect(body).toMatchObject({ status: 'draft', reviewedAt: null });
      expect(stored().reviewedBy).toBeNull();
      await expectRefused(act('release'), 409, 'assessment_not_reviewed');
    });
  });

  describe('review and release', () => {
    it('goes draft, reviewed, released, and repeats are harmless', async () => {
      await boot();
      await expectRefused(act('release'), 409, 'assessment_not_reviewed');

      const reviewed = await act('review').expect(200);
      expect(reviewed.body).toMatchObject({
        status: 'reviewed',
        revision: 1,
        reviewedAt: expect.any(String),
        releasedAt: null,
      });
      expect(stored().reviewedBy).toBe(ctx.lecturer.userId);
      expect((await act('review', 0).expect(200)).body).toEqual(reviewed.body);

      const released = await act('release').expect(200);
      const { releasedAt } = released.body;
      expect(released.body).toMatchObject({
        status: 'released',
        revision: 2,
        releasedAt: expect.any(String),
        releases: [{ number: 1, releasedAt, withdrawnAt: null }],
      });
      expect((await act('release', 1).expect(200)).body).toEqual(released.body);

      expect(stored().releases).toEqual([
        {
          number: 1,
          revision: 1,
          releasedAt: new Date(releasedAt),
          releasedBy: ctx.lecturer.userId,
          reviewedBy: ctx.lecturer.userId,
          withdrawnAt: null,
          withdrawnBy: null,
          criteria: stored().criteria,
          outcomes: stored().outcomes,
          suggestions: stored().suggestions,
        },
      ]);
      expect(JSON.stringify(released.body)).not.toContain('releasedBy');

      const edit = { criteria: [{ code: 'B', lecturerScore: 0.1 }] };
      await expectRefused(patch(edit), 409, 'assessment_released');
      await expectRefused(act('review'), 409, 'assessment_released');
    });

    it('refuses an old revision', async () => {
      await boot();
      await patch({ criteria: [{ code: 'B', lecturerScore: 0.1 }] });
      await expectRefused(act('review', 0), 409, 'assessment_conflict');
      await act('review', 1).expect(200);
      await expectRefused(act('release', 1), 409, 'assessment_conflict');
    });

    // Người khác đã sửa rồi duyệt: người gọi không được nghe là chính bản mình thấy đã được duyệt.
    it.each([
      ['review', 'reviewed'],
      ['release', 'released'],
    ] as const)(
      '%s refuses any revision but the last one when the record is already %s',
      async (action, status) => {
        await boot({ status, revision: 3 });
        for (const revision of [0, 1, 3, 999]) {
          await expectRefused(
            act(action, revision),
            409,
            'assessment_conflict',
          );
        }
        const { body } = await act(action, 2).expect(200);
        expect(body).toMatchObject({ status, revision: 3 });
      },
    );

    it.each([{}, { revision: -1 }, { revision: '0' }, { revision: 0.5 }])(
      'answers 400 to %j',
      async (body) => {
        await boot();
        for (const action of ['review', 'release']) {
          await ctx.post(`${url}/${action}`, body, ctx.lecturer).expect(400);
        }
      },
    );

    // `revision` giữ nguyên: chỉ điều kiện `status` của lần ghi chặn được.
    it.each([
      ['review', 'draft', 'released'],
      ['release', 'reviewed', 'draft'],
      ['withdraw', 'released', 'reviewed'],
    ] as const)(
      '%s writes nothing when a %s record is %s by then',
      async (action, status, changed) => {
        await boot({ status, releases: [{ number: 1, withdrawnAt: null }] });
        changeBeforeWrite({ status: changed });
        const res = await act(action, 0).expect(409);
        expect(res.body.code).toBe('assessment_conflict');
        expect(stored()).toMatchObject({
          status: changed,
          revision: 0,
          releases: [{ number: 1, withdrawnAt: null }],
        });
      },
    );

    it.each([
      ['review', 'draft', 'reviewed'],
      ['release', 'reviewed', 'released'],
    ] as const)(
      '%s answers the record that a parallel call just moved on',
      async (action, status, moved) => {
        await boot({ status });
        changeBeforeWrite({ status: moved, revision: 1 });
        const { body } = await act(action, 0).expect(200);
        expect(body).toMatchObject({ status: moved, revision: 1 });

        // Đã đi xa hơn một bước: không còn là bản người gọi thấy.
        ctx.assessmentModel.docs[0] = { ...stored(), status, revision: 1 };
        changeBeforeWrite({ status: moved, revision: 4 });
        const late = await act(action, 1).expect(409);
        expect(late.body.code).toBe('assessment_conflict');
      },
    );

    const WITHDRAWN = {
      number: 1,
      withdrawnAt: new Date('2026-12-24T09:00:00Z'),
    };

    it('the same withdrawal twice gives the same record', async () => {
      await boot();
      await act('review').expect(200);
      await act('release').expect(200);
      const first = await act('withdraw', 2).expect(200);
      expect(first.body).toMatchObject({ status: 'reviewed', revision: 3 });
      const before = JSON.stringify(stored());
      expect((await act('withdraw', 2).expect(200)).body).toEqual(first.body);
      expect(JSON.stringify(stored())).toBe(before);
    });

    it('withdraw answers the record that a parallel call just withdrew', async () => {
      await boot({
        status: 'released',
        releases: [{ number: 1, withdrawnAt: null }],
      });
      changeBeforeWrite({
        status: 'reviewed',
        revision: 1,
        releases: [WITHDRAWN],
      });
      const { body } = await act('withdraw', 0).expect(200);
      expect(body).toMatchObject({ status: 'reviewed', revision: 1 });
    });

    it('a withdrawal with a stale revision is still refused', async () => {
      await boot({ status: 'reviewed', revision: 3, releases: [WITHDRAWN] });
      for (const revision of [0, 1, 3, 999]) {
        await expectRefused(
          act('withdraw', revision),
          409,
          'assessment_not_released',
        );
      }
    });

    it.each<[string, object[]]>([
      ['was never released', []],
      [
        'has a release that was not withdrawn',
        [{ number: 1, withdrawnAt: null }],
      ],
    ])('withdraw is refused when the record %s', async (_, releases) => {
      await boot({ status: 'reviewed', revision: 1, releases });
      await expectRefused(act('withdraw', 0), 409, 'assessment_not_released');
    });

    it('never releases a class upload', async () => {
      await boot({ source: 'bulk' });
      await act('review').expect(200);
      await expectRefused(act('release'), 409, 'bulk_not_releasable');
    });
  });

  it('answers the 404 of an unknown id on every route to everyone who does not manage the assignment', async () => {
    await boot();
    const unknown = (
      await ctx.get(`/assessments/${newId()}`, ctx.lecturer).expect(404)
    ).body;
    for (const who of [ctx.student, ctx.otherLecturer, ctx.demoted]) {
      for (const call of [
        ctx.get(url, who),
        patch({}, who),
        act('review', 0, who),
        act('release', 0, who),
      ]) {
        expect((await call.expect(404)).body).toEqual(unknown);
      }
    }
    expect(stored()).toMatchObject({ status: 'draft', revision: 0 });
    await act('review', 0, ctx.admin).expect(200);
  });
});
