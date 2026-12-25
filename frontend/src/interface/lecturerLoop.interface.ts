// Types of contract K21 (M3), copied as written there; `VersionDiffSection.truncated` is C20 (M6).

export type EscalationStatus = 'open' | 'answered' | 'closed';
export type EscalationReason = 'not_in_spec' | 'low_confidence' | 'student_flagged';
export type FeedbackRating = 'correct' | 'wrong';
export interface MessageFeedback { rating: FeedbackRating; reason: string | null; updatedAt: string }
export interface EscalationStudentView { id: string; messageId: string; reason: EscalationReason; status: EscalationStatus; createdAt: string; resolvedAt: string | null }
export interface EscalationLecturerView { id: string; assignmentId: string; assignmentTitle: string; question: string; botAnswer: string; botStatus: string; reason: EscalationReason; status: EscalationStatus; faqEntryId: string | null; resolutionNote: string | null; createdAt: string; resolvedAt: string | null }
export interface FaqView { id: string; assignmentId: string; seq: number; ref: string; question: string; answer: string; appliesFromVersion: number; status: 'published' | 'retired'; ingestStatus: 'queued' | 'running' | 'ready' | 'failed'; ingestError: { code: string; message: string } | null; revisionOf: string | null; sourceEscalationId: string | null; removalPending: boolean; createdAt: string; updatedAt: string }
export type PersonalDataKind = 'email' | 'phone' | 'student_id';
export type NotificationView =
  | { id: string; kind: 'escalation_resolved'; assignmentId: string; createdAt: string; readAt: string | null; payload: { escalationId: string; messageId: string; sessionId: string; status: 'answered' | 'closed'; faq: { id: string; question: string; answer: string } | null; note: string | null } }
  | { id: string; kind: 'spec_updated'; assignmentId: string; createdAt: string; readAt: string | null; payload: { documentId: string; version: number; changeSummary: string | null } };
export interface SectionStats { questions: number; escalations: number; rated: number; wrong: number; wrongRate: number | null }
export interface QuestionReport { assignmentId: string; generatedAt: string; totals: SectionStats & { declinedCode: number; answeredByFaq: number; byStatus: Record<'answered' | 'general' | 'not_in_spec' | 'declined_code' | 'out_of_scope' | 'low_confidence', number> }; sections: (SectionStats & { key: string; label: string })[]; unsectioned: SectionStats }
export interface VersionDiffSection { status: 'changed' | 'added' | 'removed'; oldKey: string | null; newKey: string | null; oldTitle: string | null; newTitle: string | null; ops: { tag: 'equal' | 'replace' | 'delete' | 'insert'; old: string; new: string }[]; truncated?: boolean | null }
export interface SpecVersionDiffView { documentId: string; version: number; previous: { documentId: string; version: number } | null; state: 'none' | 'pending' | 'ready' | 'unavailable'; sections: VersionDiffSection[]; unchangedCount: number; truncated: boolean; changeSummary: { text: string; source: 'llm' | 'lecturer'; status: 'draft' | 'confirmed' } | null }
