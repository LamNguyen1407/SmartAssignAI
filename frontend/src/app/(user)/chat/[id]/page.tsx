"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChatHistoryDrawer } from "@/components/chat/ChatHistoryDrawer";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { ChatThread } from "@/components/chat/ChatThread";
import ChatSidebar from "@/components/chat/ChatSidebar";
import { MessageActions } from "@/components/chat/MessageActions";
import { NotificationBell } from "@/components/chat/NotificationBell";
import { SpecUpdateBanner } from "@/components/chat/SpecUpdateBanner";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChatMessageDto, ChatSession } from "@/interface/chat.interface";
import { getErrorMessage } from "@/lib/api-error";
import { chatKeys } from "@/services/chat.keys";
import { fetchChatSessionById, getMessagesBySession } from "@/services/chat.service";
import { consentKeys } from "@/services/consent.service";
import { useChatStreamStore } from "@/stores/useChatStreamStore";

export default function ChatDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const stream = useChatStreamStore((s) => s.streams[id]);
  const inFlight = useChatStreamStore((s) => s.inFlight[id] ?? false);
  const ask = useChatStreamStore((s) => s.ask);
  const stop = useChatStreamStore((s) => s.stop);
  const clear = useChatStreamStore((s) => s.clear);

  const session = useQuery({
    queryKey: chatKeys.session(id),
    queryFn: async (): Promise<ChatSession> => (await fetchChatSessionById(id)).data,
    retry: (count, err) => !(isAxiosError(err) && err.response?.status === 404) && count < 2,
  });
  const messages = useQuery({
    queryKey: chatKeys.messages(id),
    queryFn: async (): Promise<ChatMessageDto[]> => (await getMessagesBySession(id)).data,
  });

  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: chatKeys.messages(id) });
    void queryClient.invalidateQueries({ queryKey: chatKeys.sessions() });
  };

  const finalId = stream?.final?.messageId;
  const history = messages.data;
  // Both messages are stored before `final`; the body stays open while the server
  // stores the conversation memory, so load the history now rather than at settle.
  useEffect(() => {
    if (finalId) void queryClient.invalidateQueries({ queryKey: chatKeys.messages(id) });
  }, [finalId, queryClient, id]);
  useEffect(() => {
    if (finalId && history?.some((m) => m._id === finalId)) clear(id);
  }, [finalId, history, clear, id]);
  const streaming = stream?.phase === "streaming";

  const consentError = stream?.error?.code === "llm_consent_required";
  useEffect(() => {
    if (consentError) void queryClient.invalidateQueries({ queryKey: consentKeys.llm() });
  }, [consentError, queryClient]);

  const notFound = isAxiosError(session.error) && session.error.response?.status === 404;
  const loadError = session.isError ? session : messages.isError ? messages : null;
  const extraDisabledReason = session.isError
    ? "Không tải được cuộc hội thoại."
    : messages.isError
      ? "Không tải được lịch sử hội thoại."
      : session.isSuccess
        ? null
        : "Đang tải cuộc hội thoại…";

  return (
    <div className="flex h-[calc(100vh-80px)] gap-6 bg-[#F0F2F5] p-3 lg:p-5">
      <aside className="hidden w-72 flex-col overflow-hidden rounded-[2rem] border border-slate-700/50 bg-[#1E293B] shadow-2xl lg:flex">
        <ChatSidebar />
      </aside>

      <main className="relative flex flex-1 flex-col overflow-hidden rounded-[2rem] border border-gray-100 bg-white shadow-sm">
        {notFound ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <p>Không tìm thấy cuộc hội thoại</p>
            <Link href="/chat" className="text-primary underline">
              Về trang chat
            </Link>
          </div>
        ) : (
          <>
            <header className="flex h-16 shrink-0 items-center gap-2 border-b px-6">
              <ChatHistoryDrawer />
              <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-gray-700">
                {session.data?.assignmentId?.title ?? session.data?.title ?? ""}
              </h2>
              <NotificationBell />
            </header>
            {session.data?.assignmentId && (
              <SpecUpdateBanner assignmentId={session.data.assignmentId._id} />
            )}
            <div className="min-h-0 flex-1">
              {loadError ? (
                <Alert variant="destructive" className="m-6 w-auto">
                  <AlertDescription className="flex flex-col items-start gap-2">
                    {getErrorMessage(loadError.error)}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void loadError.refetch()}
                    >
                      Thử lại
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : messages.isPending || session.isPending ? (
                <div className="flex flex-col gap-4 p-6">
                  <Skeleton className="h-10 w-1/2 self-end" />
                  <Skeleton className="h-24 w-2/3" />
                </div>
              ) : (
                <ChatThread
                  messages={history ?? []}
                  stream={stream}
                  retryDisabled={inFlight}
                  onRetry={() => stream && ask(id, stream.question, settle)}
                  renderActions={(m) => <MessageActions message={m} sessionId={id} />}
                />
              )}
            </div>
            <div className="min-h-0 overflow-y-auto border-t p-4">
              <ChatPanel
                session={session.data ?? null}
                extraDisabledReason={extraDisabledReason}
                streaming={streaming}
                saving={inFlight && !streaming}
                onSend={(q) => {
                  // The stream store keeps the question (Thử lại resends it), so the draft can go.
                  ask(id, q, settle);
                  return true;
                }}
                onStop={() => stop(id)}
              />
              <p className="mt-3 text-center text-[11px] font-medium italic text-gray-400">
                AI có thể mắc sai sót, vui lòng xác thực lại thông tin quan trọng!
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
