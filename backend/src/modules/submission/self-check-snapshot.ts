import { Assignment } from 'src/model/schemas/assignment.schema';
import { DocumentFile } from 'src/model/schemas/document.schema';
import { Submission } from 'src/model/schemas/submission.schema';
import {
  TestGroup,
  TestGroupCompare,
  TestGroupKind,
  TestGroupVisibility,
} from 'src/model/schemas/testGroup.schema';
import { AssessmentRequest } from '../ai/ai-contract';
import { CheckRules } from '../check-config/check-rules';
import { sha256Hex } from './snapshot-hash';

const MAX_STARTER_FILENAME = 255; // C2

// Phần chung của bản chụp tự kiểm tra và bản chụp đánh giá.
export interface CheckSnapshot {
  compileCommand: string;
  submitFiles: string[];
  rules: CheckRules;
  starter: { storageId: string; filename: string } | null;
  testGroups: {
    groupId: string;
    name: string;
    visibility: TestGroupVisibility;
    kind: TestGroupKind;
    compileCommand: string;
    compare: TestGroupCompare;
    storageId: string;
  }[];
}

// Cấu hình của bài tập lớn tại lúc nộp; giảng viên sửa sau đó không đổi bài đã nộp.
export interface SelfCheckSnapshot extends CheckSnapshot {
  mode: 'self_check';
}

export function buildSelfCheckSnapshot(
  assignment: Assignment,
  starterDoc: Pick<DocumentFile, 'storageId' | 'filename'> | null,
  groups: TestGroup[],
): SelfCheckSnapshot {
  return {
    mode: 'self_check',
    ...snapshotCheckConfig(
      assignment,
      starterDoc,
      groups.filter((group) => group.visibility === 'public'),
    ),
  };
}

export function snapshotCheckConfig(
  assignment: Assignment,
  starterDoc: Pick<DocumentFile, 'storageId' | 'filename'> | null,
  groups: TestGroup[],
): CheckSnapshot {
  return {
    compileCommand: assignment.compileCommand,
    submitFiles: [...assignment.submitFiles],
    rules: {
      allowedIncludes: [...assignment.rules.allowedIncludes],
      bannedPatterns: [...assignment.rules.bannedPatterns],
    },
    starter: starterDoc
      ? {
          storageId: starterDoc.storageId,
          // Đếm theo code point, cùng cách với `max_length` của ai-api.
          filename: Array.from(starterDoc.filename)
            .slice(0, MAX_STARTER_FILENAME)
            .join(''),
        }
      : null,
    testGroups: groups.map((group) => ({
      groupId: String(group._id),
      name: group.name,
      visibility: group.visibility,
      kind: group.kind,
      compileCommand: group.compileCommand ?? assignment.compileCommand,
      compare: group.compare,
      storageId: group.storageId,
    })),
  };
}

export function contentKeyOf(
  files: { name: string; sha256: string }[],
  snapshotHash: string,
): string {
  const lines = files.map((file) => `${file.name}:${file.sha256}`).sort();
  return sha256Hex([...lines, snapshotHash].join('\n'));
}

// Chỉ dựng từ bài đã lưu, nên gửi lại sau khi giảng viên đổi cấu hình vẫn đúng bản chụp.
export function buildAssessmentRequest(
  submission: Submission,
): AssessmentRequest {
  const { snapshot } = submission;
  return {
    submissionId: String(submission._id),
    assignmentId: String(submission.assignmentId),
    mode: submission.mode,
    studentRef: submission.studentRef,
    files: submission.files.map(({ name, storageId, sha256, size }) => ({
      name,
      storageId,
      sha256,
      size,
    })),
    starter: snapshot.starter,
    compileCommand: snapshot.compileCommand,
    submitFiles: snapshot.submitFiles,
    rules: snapshot.rules,
    testGroups: snapshot.testGroups,
  };
}
