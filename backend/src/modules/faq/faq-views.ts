import { IngestStatus } from 'src/model/schemas/document.schema';
import { FaqEntry, FaqStatus } from 'src/model/schemas/faqEntry.schema';
import { FaqNotice } from '../notification/notification.service';

// Hình của K21 (phụ lục hợp đồng M3).
export interface FaqView {
  id: string;
  assignmentId: string;
  seq: number;
  ref: string;
  question: string;
  answer: string;
  appliesFromVersion: number;
  status: FaqStatus;
  ingestStatus: IngestStatus;
  ingestError: { code: string; message: string } | null;
  revisionOf: string | null;
  sourceEscalationId: string | null;
  // Đã rút nhưng ai-api chưa xác nhận gỡ: bot có thể còn dùng mục này.
  removalPending: boolean;
  createdAt: string;
  updatedAt: string;
}

export const toFaqNotice = (e: FaqEntry & { _id?: unknown }): FaqNotice => ({
  id: String(e._id),
  question: e.question,
  answer: e.answer,
});

export function toFaqView(
  e: FaqEntry & { _id?: unknown; createdAt?: Date; updatedAt?: Date },
): FaqView {
  return {
    id: String(e._id),
    assignmentId: String(e.assignmentId),
    seq: e.seq,
    ref: `f${e.seq}`,
    question: e.question,
    answer: e.answer,
    appliesFromVersion: e.appliesFromVersion,
    status: e.status,
    ingestStatus: e.ingestStatus,
    ingestError: e.ingestError
      ? { code: e.ingestError.code, message: e.ingestError.message }
      : null,
    revisionOf: e.revisionOf ? String(e.revisionOf) : null,
    sourceEscalationId: e.sourceEscalationId
      ? String(e.sourceEscalationId)
      : null,
    removalPending: e.status === 'retired' && !e.removedAt,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}
