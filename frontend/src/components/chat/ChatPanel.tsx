"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2Icon } from "lucide-react";
import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ChatSession } from "@/interface/chat.interface";
import { getErrorMessage } from "@/lib/api-error";
import { consentKeys, llmConsentQueryOptions } from "@/services/consent.service";
import { ChatComposer } from "./ChatComposer";
import { LlmConsentCard } from "./LlmConsentCard";

// Decides what replaces the composer, in order: consent loading, consent error,
// consent missing, legacy (read-only) session, closed assignment, open composer.
// `session` is null on the new-chat page; the page then passes the reason it
// cannot send yet (no assignment chosen) in `extraDisabledReason`.
export function ChatPanel({
  session,
  extraDisabledReason,
  streaming,
  saving,
  onSend,
  onStop,
  initialValue,
}: {
  session: ChatSession | null;
  extraDisabledReason: string | null;
  streaming: boolean;
  saving: boolean;
  onSend: (question: string) => boolean | Promise<boolean>;
  onStop: () => void;
  initialValue?: string;
}) {
  const queryClient = useQueryClient();
  const consent = useQuery(llmConsentQueryOptions());

  if (consent.isPending) {
    return (
      <div className="flex justify-center p-4" role="status" aria-label="Đang tải">
        <Loader2Icon className="animate-spin" />
      </div>
    );
  }
  // A failed refresh keeps the composer: it may hold a typed question.
  if (consent.isError && !consent.data) {
    return (
      <Alert variant="destructive" className="mx-auto max-w-3xl">
        <AlertDescription className="flex flex-col items-start gap-2">
          {getErrorMessage(consent.error)}
          <Button type="button" size="sm" variant="outline" onClick={() => void consent.refetch()}>
            Thử lại
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (consent.data.consentedAt === null) {
    return (
      <LlmConsentCard
        onAccepted={() => void queryClient.invalidateQueries({ queryKey: consentKeys.llm() })}
      />
    );
  }
  if (session && !session.assignmentId) {
    return (
      <Alert className="mx-auto max-w-3xl">
        <AlertDescription className="flex flex-col items-start gap-2">
          Phiên cũ — chỉ xem. Tạo phiên mới theo bài tập lớn để hỏi tiếp.
          <Button asChild size="sm" variant="outline">
            <Link href="/chat">Tạo phiên mới</Link>
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  const closed = session?.assignmentId && session.assignmentId.status !== "open";
  const reason = closed
    ? "Bài tập lớn này đã đóng; lịch sử vẫn xem được."
    : extraDisabledReason;
  return (
    <ChatComposer
      disabled={Boolean(closed) || extraDisabledReason !== null}
      disabledReason={reason}
      streaming={streaming}
      saving={saving}
      onSend={onSend}
      onStop={onStop}
      initialValue={initialValue}
    />
  );
}
