import { LLM_CONSENT_VERSION } from 'src/modules/me/consent.service';
import { assignmentSeed } from './check-config-app';
import { readContractJson } from './contract-fixtures';
import { newId } from './fake-model';

// Bài tập lớn mà bản chụp đánh giá đúng bằng F-M5-1.
export function assessmentSeed(fields: object = {}) {
  const fixture = readContractJson(
    'ai-contract/assessment-request-assessment-mode.json',
  );
  const starterId = newId();
  const courseId = newId();
  const assignment = assignmentSeed({
    _id: fixture.assignmentId,
    courseId,
    compileCommand: fixture.compileCommand,
    submitFiles: fixture.submitFiles,
    rules: fixture.rules,
    outcomes: fixture.outcomes,
    protectedIdentifiers: fixture.policy.protectedIdentifiers,
    currentStarterId: starterId,
    ...fields,
  });
  const assignmentId = String(assignment._id);
  return {
    assignments: [assignment],
    documents: [{ _id: starterId, kind: 'starter', ...fixture.starter }],
    groups: fixture.testGroups.map(({ groupId, ...group }, i) => ({
      ...group,
      _id: groupId,
      assignmentId,
      createdAt: new Date(Date.UTC(2026, 0, i + 1)),
    })),
    criteria: fixture.criteria.map((criterion) => ({
      ...criterion,
      _id: newId(),
      assignmentId,
      specSections: ['3.1'],
      revision: 0,
    })),
    courses: [
      {
        _id: courseId,
        name: 'Môn A',
        outcomes: ['L.O.1', 'L.O.2', 'L.O.3'].map((code) => ({
          code,
          description: `Mô tả ${code}`,
        })),
      },
    ],
  };
}

// Sinh viên giả đã đồng ý bản hiện hành.
export const studentSeed = (fields: object = {}) => ({
  name: 'Sinh Viên Mẫu',
  username: 'svmau01',
  email: '0000001@example.com',
  phoneNumber: null,
  llmConsentAt: new Date('2026-12-01T00:00:00Z'),
  llmConsentVersion: LLM_CONSENT_VERSION,
  ...fields,
});
