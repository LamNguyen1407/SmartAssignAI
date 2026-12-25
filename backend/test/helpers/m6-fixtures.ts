import { Assessment } from 'src/model/schemas/assessment.schema';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { Course } from 'src/model/schemas/course.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { Role } from 'src/model/schemas/user.schema';
import { AuthUser } from 'src/modules/assignment/assignment-access';
import { newId } from './fake-model';
import { LecturerLoop } from './lecturer-loop-app';

const ASSIGNMENT_ID = '665f00000000000000000601';
const TEST_GROUP_ID = '665f00000000000000000609';

// Lớp giả của F-M6-3: ba bài được tính, một bài còn là nháp, hai bài tự kiểm tra không bao giờ
// được tính dù mới hơn và đã công bố.
export function buildClassFixture(
  opts: { includeDraftStudent?: boolean } = {},
) {
  const user = (role: Role): AuthUser => ({ userId: newId(), role });
  const users = {
    lecturer: user(Role.LECTURE),
    otherLecturer: user(Role.LECTURE),
    admin: user(Role.ADMIN),
    student: user(Role.USER),
  };
  const course = {
    _id: newId(),
    id: 'CO1',
    name: 'Môn A',
    outcomes: [
      {
        code: 'L.O.1',
        description: 'Vận dụng kỹ thuật lập trình để giải bài toán',
      },
    ],
  };
  const assignment = {
    _id: ASSIGNMENT_ID,
    courseId: course._id,
    semester: 'HK251',
    index: 1,
    title: 'Trạm sạc xe điện',
    status: 'open',
    lecturerIds: [users.lecturer.userId],
    outcomes: [
      {
        code: 'CĐR1',
        description: 'Cài đặt hàm xử lý dữ liệu theo đặc tả',
        courseOutcomeCodes: ['L.O.1'],
      },
    ],
    outcomeThreshold: 0.6,
  };
  const criteria = [
    {
      _id: newId(),
      assignmentId: ASSIGNMENT_ID,
      code: 'C2',
      title: 'Tính tiền một phiên sạc đúng',
      evidence: 'tests',
      outcomeCodes: ['CĐR1'],
      specSections: ['3.2'],
      weight: 1,
      threshold: 0.5,
    },
  ];

  const submissions: Record<string, any>[] = [];
  const assessments: Record<string, any>[] = [];
  const add = (row: {
    studentRef: string;
    status: string;
    outcome: number;
    courseOutcome: number;
    score: number;
    lecturerLevel?: number;
    mode?: string;
    createdAt?: Date;
  }) => {
    const submissionId = newId();
    submissions.push({
      _id: submissionId,
      assignmentId: ASSIGNMENT_ID,
      mode: row.mode ?? 'assessment',
      source: 'bulk',
      studentRef: row.studentRef,
      studentLabel: row.studentRef,
      createdAt: row.createdAt ?? new Date('2026-12-10T08:00:00.000Z'),
    });
    const lecturerLevel = row.lecturerLevel ?? null;
    assessments.push({
      _id: newId(),
      submissionId,
      assignmentId: ASSIGNMENT_ID,
      source: 'bulk',
      studentRef: row.studentRef,
      status: row.status,
      criteria: [
        {
          code: 'C2',
          threshold: 0.5,
          score: row.score,
          lecturerScore: lecturerLevel === null ? null : lecturerLevel / 3,
          lecturerLevel,
          evidenceRefs: [
            {
              kind: 'test_group',
              groupId: TEST_GROUP_ID,
              name: 'biên',
              visibility: 'hidden',
              passed: row.score === 1 ? 4 : 3,
              total: 4,
            },
          ],
        },
      ],
      outcomes: [
        { level: 'assignment', code: 'CĐR1', attainment: row.outcome },
        { level: 'course', code: 'L.O.1', attainment: row.courseOutcome },
      ].map((o) => ({ ...o, met: o.attainment >= 0.6 })),
    });
  };

  add({
    studentRef: 'SV-01',
    status: 'reviewed',
    outcome: 0.9,
    courseOutcome: 0.8,
    score: 1,
  });
  add({
    studentRef: 'SV-02',
    status: 'reviewed',
    outcome: 0.5,
    courseOutcome: 0.45,
    score: 0.9,
    lecturerLevel: 1,
  });
  add({
    studentRef: 'SV-03',
    status: 'released',
    outcome: 0.65,
    courseOutcome: 0.533333,
    score: 2 / 3,
  });
  if (opts.includeDraftStudent ?? true) {
    add({
      studentRef: 'SV-04',
      status: 'draft',
      outcome: 0.1,
      courseOutcome: 0.1,
      score: 0.2,
    });
  }
  for (const studentRef of ['SV-01', 'SV-05']) {
    add({
      studentRef,
      mode: 'self_check',
      status: 'released',
      outcome: 0,
      courseOutcome: 0,
      score: 0,
      createdAt: new Date('2026-12-11T08:00:00.000Z'),
    });
  }
  return { assignment, course, criteria, submissions, assessments, users };
}

export type ClassFixture = ReturnType<typeof buildClassFixture>;

export async function insertClassFixture(
  loop: LecturerLoop,
  fixture: ClassFixture,
) {
  await loop.model(Course).insertMany([fixture.course]);
  await loop.model(Assignment).insertMany([fixture.assignment]);
  await loop.model(Criterion).insertMany(fixture.criteria);
  await loop.model(Submission).insertMany(fixture.submissions);
  await loop.model(Assessment).insertMany(fixture.assessments);
}
