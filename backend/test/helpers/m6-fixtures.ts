import { Assessment } from 'src/model/schemas/assessment.schema';
import { Assignment } from 'src/model/schemas/assignment.schema';
import { ChatSession } from 'src/model/schemas/chatSession.schema';
import { Course } from 'src/model/schemas/course.schema';
import { Criterion } from 'src/model/schemas/criterion.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Escalation } from 'src/model/schemas/escalation.schema';
import { Message } from 'src/model/schemas/message.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import { Role } from 'src/model/schemas/user.schema';
import { AuthUser } from 'src/modules/assignment/assignment-access';
import { newId } from './fake-model';
import { LecturerLoop } from './lecturer-loop-app';

const ASSIGNMENT_ID = '665f00000000000000000601';
const TEST_GROUP_ID = '665f00000000000000000609';

// Lớp giả của F-M6-3: ba bài được tính, một bài còn là nháp, hai bài tự kiểm tra không bao giờ
// được tính dù mới hơn và đã công bố. `copies` nhân bản lớp với sinh viên mới.
export function buildClassFixture(
  opts: { includeDraftStudent?: boolean; copies?: number } = {},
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
  const spec = {
    _id: newId(),
    assignmentId: ASSIGNMENT_ID,
    courseId: course._id,
    kind: 'spec',
    version: 1,
    ingestStatus: 'ready',
    ingestSummary: {
      outline: [
        {
          ref: 'p3',
          page: 3,
          sectionPath: [
            '3. Nhiệm vụ',
            '3.2. Nhiệm vụ 2: Tính tiền một phiên sạc',
          ],
          sectionNo: '3.2',
        },
      ],
    },
  };
  const assignment = {
    _id: ASSIGNMENT_ID,
    courseId: course._id,
    semester: 'HK251',
    index: 1,
    title: 'Trạm sạc xe điện',
    status: 'open',
    lecturerIds: [users.lecturer.userId],
    currentSpecId: spec._id,
    protectedIdentifiers: ['normalizePlate', 'calculateFee', 'totalFeeByPlate'],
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

  for (let copy = 0; copy < (opts.copies ?? 1); copy++) {
    const label = (n: number) => `SV-${String(copy * 5 + n).padStart(2, '0')}`;
    add({
      studentRef: label(1),
      status: 'reviewed',
      outcome: 0.9,
      courseOutcome: 0.8,
      score: 1,
    });
    add({
      studentRef: label(2),
      status: 'reviewed',
      outcome: 0.5,
      courseOutcome: 0.45,
      score: 0.9,
      lecturerLevel: 1,
    });
    add({
      studentRef: label(3),
      status: 'released',
      outcome: 0.65,
      courseOutcome: 0.533333,
      score: 2 / 3,
    });
    if (opts.includeDraftStudent ?? true) {
      add({
        studentRef: label(4),
        status: 'draft',
        outcome: 0.1,
        courseOutcome: 0.1,
        score: 0.2,
      });
    }
    for (const studentRef of [label(1), label(5)]) {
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
  }
  return {
    assignment,
    course,
    spec,
    criteria,
    submissions,
    assessments,
    users,
  };
}

export type ClassFixture = ReturnType<typeof buildClassFixture>;

export async function insertClassFixture(
  loop: LecturerLoop,
  fixture: ClassFixture,
) {
  await loop.model(Course).insertMany([fixture.course]);
  await loop.model(Assignment).insertMany([fixture.assignment]);
  await loop.model(DocumentFile).insertMany([fixture.spec]);
  await loop.model(Criterion).insertMany(fixture.criteria);
  await loop.model(Submission).insertMany(fixture.submissions);
  await loop.model(Assessment).insertMany(fixture.assessments);
}

// Hỏi đáp của F-M6-4: ba sinh viên hỏi về mục 3.2, người thứ nhất xin thêm code. `copies` nhân bản
// với sinh viên mới.
export function buildBridgeMessages(
  fixture: ClassFixture,
  opts: { copies?: number } = {},
) {
  const sessions: { _id: string; userId: string; assignmentId: string }[] = [];
  const messages: {
    _id: string;
    sessionId: string;
    type: string;
    status: string;
    citations: { kind: string; section: string; sectionNo: string | null }[];
    feedback?: { rating: 'correct' | 'wrong' };
  }[] = [];
  const escalations: {
    assignmentId: string;
    messageId: string;
    sessionId: string;
  }[] = [];
  const assignmentId = fixture.assignment._id;
  const cite = (section: string, sectionNo: string) => ({
    kind: 'spec',
    section,
    sectionNo,
  });
  const task2 = cite('3.2. Nhiệm vụ 2: Tính tiền một phiên sạc', '3.2');
  for (let copy = 0; copy < (opts.copies ?? 1); copy++) {
    const [first, second, third] = [1, 2, 3].map(() => {
      const session = { _id: newId(), userId: newId(), assignmentId };
      sessions.push(session);
      return session._id;
    });
    const answer = (
      sessionId: string,
      citations: (typeof messages)[number]['citations'],
      extra: Partial<(typeof messages)[number]> = {},
    ) => {
      const message = {
        _id: newId(),
        sessionId,
        type: 'assistant',
        status: 'answered',
        citations,
        ...extra,
      };
      messages.push(message);
      return message._id;
    };
    const escalated = answer(first, [task2, cite('3.2.1. Ví dụ', '3.2.1')], {
      feedback: { rating: 'wrong' },
    });
    answer(second, [task2], { feedback: { rating: 'correct' } });
    answer(third, [task2]);
    answer(first, [], { status: 'declined_code' });
    escalations.push({ assignmentId, messageId: escalated, sessionId: first });
  }
  return { sessions, messages, escalations };
}

export type BridgeMessages = ReturnType<typeof buildBridgeMessages>;

export async function insertBridgeMessages(
  loop: LecturerLoop,
  { sessions, messages, escalations }: BridgeMessages,
) {
  await loop.model(ChatSession).insertMany(sessions);
  await loop.model(Message).insertMany(messages);
  await loop.model(Escalation).insertMany(escalations);
}

// Đường dẫn mọi khoá lồng của một JSON, phần tử mảng ghi `[]` (`rows[].criteria[].code`).
export function keyPaths(obj: unknown): string[] {
  const paths = new Set<string>();
  const walk = (value: unknown, prefix: string) => {
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, `${prefix}[]`));
    } else if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        const path = prefix ? `${prefix}.${key}` : key;
        paths.add(path);
        walk(child, path);
      }
    }
  };
  walk(obj, '');
  return [...paths].sort();
}
