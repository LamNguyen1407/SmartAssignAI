import type { MessageFeedback } from "./lecturerLoop.interface";

export enum MessageType {
  USER = "user",
  ASSISTANT = "assistant",
  SYSTEM = "system",
}

export interface Message {
  id: string;
  type: MessageType;
  content: string;
  timestamp: Date;
}

export interface ChatSession {
  _id: string;
  courseId: {
    _id: string;
    name: string;
  };
  userId: string;
  summaryContext?: string;
  documentId?: string;
  assignmentId?: { _id: string; title: string; status: string };
  title: string;
  createdAt: string;
  updatedAt: string;
}

export type AnswerStatus =
  | "answered"
  | "general"
  | "not_in_spec"
  | "declined_code"
  | "out_of_scope"
  | "low_confidence";

export interface Citation {
  documentId: string;
  version: number;
  ref: string;
  page: number | null;
  section: string;
  sectionNo: string | null; // not shown in M1; M3/M6 use it
  quote: string;
  kind: "spec" | "faq";
}

export interface FinalEvent {
  status: AnswerStatus;
  answer: string;
  citations: Citation[];
  mode: "full_context" | "retrieval";
  suggestedTitle: string | null;
  messageId: string;
  userMessageId: string;
}

export interface StreamErrorEvent {
  code: string;
  message: string;
  retryable: boolean;
}

export type ChatStreamEvent =
  | { event: "step"; data: { name: string } }
  | { event: "delta"; data: { text: string } }
  | { event: "final"; data: FinalEvent }
  | { event: "error"; data: StreamErrorEvent };

export interface ChatMessageDto {
  _id: string;
  type: "user" | "assistant";
  content: string;
  createdAt: string;
  status?: AnswerStatus;
  citations?: Citation[];
  feedback?: MessageFeedback;
}
