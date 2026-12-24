"use client";

import { useState, type ReactNode } from "react";
import { Loader2Icon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent, MessageHeader } from "@/components/ui/message";
import { ANSWER_STATUS_LABELS, CITATION_GRANULARITY_NOTE } from "@/const/answer-status";
import { STEP_LABELS } from "@/const/chatSteps";
import type { AnswerStatus, Citation } from "@/interface/chat.interface";
import { citationLabel } from "@/lib/citations";
import { AnswerMarkdown } from "./AnswerMarkdown";
import { CitationSheet } from "./CitationSheet";

export function AssistantMessage({
  text,
  status,
  citations,
  steps,
  streaming,
  actions,
}: {
  text: string;
  status: AnswerStatus | undefined;
  citations: Citation[];
  steps: string[];
  streaming: boolean;
  actions?: ReactNode;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const statusLabel = status ? ANSWER_STATUS_LABELS[status] : null;
  // Citations are only meaningful once the final event has arrived.
  const shownCitations = streaming ? [] : citations;
  const knownSteps = streaming ? steps.filter((s) => s in STEP_LABELS) : [];
  const lastStep = knownSteps[knownSteps.length - 1];

  return (
    <Message>
      <MessageContent>
        <MessageHeader>
          <Badge variant="secondary">AI</Badge>
        </MessageHeader>
        {streaming && lastStep && (
          <Marker>
            <MarkerIcon>
              <Loader2Icon className="animate-spin" />
            </MarkerIcon>
            <MarkerContent>
              {knownSteps.map((s) => STEP_LABELS[s]).join(" · ")}
            </MarkerContent>
          </Marker>
        )}
        <Bubble variant="muted">
          <BubbleContent>
            <AnswerMarkdown
              text={text}
              citations={shownCitations}
              onCite={(i) => setOpenIndex(i)}
            />
          </BubbleContent>
        </Bubble>
        {statusLabel && (
          <Alert>
            <AlertDescription>{statusLabel}</AlertDescription>
          </Alert>
        )}
        {shownCitations.length > 0 && (
          <div className="flex flex-col gap-2 text-sm">
            <ol className="flex flex-col gap-2">
              {shownCitations.map((c, i) => (
                <li key={`${c.ref}-${i}`} className="flex flex-col gap-1">
                  <button
                    type="button"
                    className="w-fit text-left text-xs font-medium text-primary hover:underline"
                    onClick={() => setOpenIndex(i + 1)}
                  >
                    {i + 1}. {citationLabel(c)} · phiên bản {c.version}
                  </button>
                  <blockquote className="border-l-2 pl-3 text-muted-foreground">
                    {c.quote}
                  </blockquote>
                </li>
              ))}
            </ol>
            <p className="text-xs text-muted-foreground">{CITATION_GRANULARITY_NOTE}</p>
          </div>
        )}
        {!streaming && actions}
      </MessageContent>
      <CitationSheet
        citation={openIndex ? (shownCitations[openIndex - 1] ?? null) : null}
        index={openIndex ?? 0}
        onClose={() => setOpenIndex(null)}
      />
    </Message>
  );
}
