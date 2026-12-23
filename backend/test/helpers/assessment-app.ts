import * as request from 'supertest';
import { Role } from 'src/model/schemas/user.schema';
import { assessmentSeed, studentSeed } from './assessment-seed';
import { authCookie } from './auth';
import { readContractJson } from './contract-fixtures';
import { newId } from './fake-model';
import { bootSubmissionApp } from './submission-app';

const F1 = readContractJson(
  'ai-contract/assessment-request-assessment-mode.json',
);
const SUCCEEDED = readContractJson(
  'ai-contract/job-assessment-mode-succeeded.json',
);
const DRAFT = readContractJson('browser-contract/assessment-view-draft.json');

const SUBMITTED_AT = '2026-12-24T08:00:00.000Z';

export type Who = { userId: string; role: Role };

type People = Record<
  'student' | 'other' | 'lecturer' | 'otherLecturer' | 'admin' | 'demoted',
  Who
>;

// App của luồng đánh giá trên bài tập lớn của F-M5-1, đủ các vai trò. Mô tả chuẩn đầu ra môn lấy từ F-M5-5.
export async function bootAssessmentApp(
  seed: {
    submissions?: (people: People) => object[];
    assessments?: object[];
  } = {},
  opts: Parameters<typeof bootSubmissionApp>[1] = {},
) {
  const people = {
    student: { userId: newId(), role: Role.USER },
    other: { userId: newId(), role: Role.USER },
    lecturer: { userId: newId(), role: Role.LECTURE },
    otherLecturer: { userId: newId(), role: Role.LECTURE },
    admin: { userId: newId(), role: Role.ADMIN },
    // Còn trong `lecturerIds` nhưng đã bị hạ vai trò (D53).
    demoted: { userId: newId(), role: Role.USER },
  };
  const base = assessmentSeed({
    lecturerIds: [people.lecturer.userId, people.demoted.userId],
  });
  const ctx = await bootSubmissionApp(
    {
      ...base,
      courses: [
        {
          ...base.courses[0],
          outcomes: DRAFT.outcomes
            .filter(({ level }) => level === 'course')
            .map(({ code, description }) => ({ code, description })),
        },
      ],
      users: [people.student, people.other, people.demoted].map(({ userId }) =>
        studentSeed({ _id: userId }),
      ),
      submissions: seed.submissions?.(people) ?? [],
      assessments: seed.assessments ?? [],
    },
    opts,
  );

  const http = () => request(ctx.app.getHttpServer());
  const as = (test: request.Test, who: Who) =>
    test.set('Cookie', authCookie(who));
  return {
    ...ctx,
    ...people,
    assignmentId: F1.assignmentId as string,
    get: (url: string, who: Who) => as(http().get(url), who),
    post: (url: string, body: object, who: Who) =>
      as(http().post(url), who).send(body),
    patch: (url: string, body: object, who: Who) =>
      as(http().patch(url), who).send(body),
    list: (who: Who, query = '') =>
      as(
        http().get(
          `/assignments/${F1.assignmentId}/submissions?mode=assessment${query}`,
        ),
        who,
      ),
    submit: (content: string, who: Who = people.student) =>
      as(http().post(`/assignments/${F1.assignmentId}/submissions`), who)
        .field('mode', 'assessment')
        .attach('files', Buffer.from(content), 'charging.cpp'),
    // ai-api báo job của bài nộp này đang ở trạng thái `fields`; mặc định đã xong với kết quả F-M5-2.
    reportJob: async (submissionId: string, fields: object = {}) => {
      const { jobId } = await ctx.submissionModel.findById(submissionId);
      ctx.jobs.set(jobId, { ...SUCCEEDED, jobId, submissionId, ...fields });
    },
  };
}

// Bài đánh giá đã gửi, đúng file của các fixture F-M5; người nộp do test truyền.
export const submissionSeed = (fields: object) => ({
  _id: newId(),
  assignmentId: F1.assignmentId,
  mode: 'assessment',
  source: 'student',
  studentRef: F1.studentRef,
  studentLabel: 'Sinh Viên Mẫu',
  llmReviewAllowed: true,
  redactedLines: {},
  files: F1.files,
  snapshot: { ...F1, mode: 'assessment' },
  snapshotHash: 'a'.repeat(64),
  contentKey: 'b'.repeat(64),
  dedupeKey: null,
  status: 'queued',
  stage: null,
  checkResult: null,
  error: null,
  jobId: newId(),
  createdAt: new Date(SUBMITTED_AT),
  updatedAt: new Date(SUBMITTED_AT),
  ...fields,
});
