import {
  Escalation,
  EscalationReason,
  EscalationStatus,
} from 'src/model/schemas/escalation.schema';

// Hình của K21 (phụ lục hợp đồng M3).
export interface EscalationStudentView {
  id: string;
  messageId: string;
  reason: EscalationReason;
  status: EscalationStatus;
  createdAt: string;
  resolvedAt: string | null;
}

// Không có `userId`, `sessionId`, `messageId`: giảng viên không biết ai hỏi (spec mục 10).
export interface EscalationLecturerView {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  question: string;
  botAnswer: string;
  botStatus: string;
  reason: EscalationReason;
  status: EscalationStatus;
  faqEntryId: string | null;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

type StoredEscalation = Escalation & { _id?: unknown; createdAt?: Date };

export function deriveEscalationReason(status: string): EscalationReason {
  return status === 'not_in_spec' || status === 'low_confidence'
    ? status
    : 'student_flagged';
}

export function toStudentView(e: StoredEscalation): EscalationStudentView {
  return {
    id: String(e._id),
    messageId: String(e.messageId),
    reason: e.reason,
    status: e.status,
    createdAt: e.createdAt.toISOString(),
    resolvedAt: e.resolvedAt?.toISOString() ?? null,
  };
}

export function toLecturerView(
  e: StoredEscalation,
  assignmentTitle: string,
): EscalationLecturerView {
  return {
    id: String(e._id),
    assignmentId: String(e.assignmentId),
    assignmentTitle,
    question: e.question,
    botAnswer: e.botAnswer,
    botStatus: e.botStatus,
    reason: e.reason,
    status: e.status,
    faqEntryId: e.faqEntryId ? String(e.faqEntryId) : null,
    resolutionNote: e.resolutionNote ?? null,
    createdAt: e.createdAt.toISOString(),
    resolvedAt: e.resolvedAt?.toISOString() ?? null,
  };
}
