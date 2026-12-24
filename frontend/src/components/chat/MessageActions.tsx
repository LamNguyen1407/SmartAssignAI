"use client";

import { useQuery } from "@tanstack/react-query";
import type { ChatMessageDto } from "@/interface/chat.interface";
import { sessionEscalationsQueryOptions } from "@/services/escalation.keys";
import { EscalateDialog } from "./EscalateDialog";
import { FeedbackButtons } from "./FeedbackButtons";

// Answers stored before M1 have no status; the backend takes neither feedback nor
// an escalation for them.
export function MessageActions({
  message,
  sessionId,
}: {
  message: ChatMessageDto;
  sessionId: string;
}) {
  const status = message.type === "assistant" ? message.status : undefined;
  // A failed read only leaves the button in its first state: escalating the same
  // message again returns the existing escalation (K21).
  const escalations = useQuery({
    ...sessionEscalationsQueryOptions(sessionId),
    enabled: status !== undefined,
  });

  if (!status) return null;
  return (
    <div className="flex flex-wrap items-start gap-2">
      <FeedbackButtons messageId={message._id} sessionId={sessionId} current={message.feedback} />
      <EscalateDialog
        messageId={message._id}
        sessionId={sessionId}
        status={status}
        escalation={escalations.data?.find((e) => e.messageId === message._id)}
      />
    </div>
  );
}
