"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ChatHistoryDrawer } from "@/components/chat/ChatHistoryDrawer";
import ChatSidebar from "@/components/chat/ChatSidebar";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { NotificationBell } from "@/components/chat/NotificationBell";
import { API_ERROR_MESSAGES, getErrorMessage } from "@/lib/api-error";
import { assignmentKeys } from "@/services/assignment.keys";
import { fetchOpenAssignments } from "@/services/assignment.service";
import { chatKeys } from "@/services/chat.keys";
import { createChatSession } from "@/services/chat.service";
import { consentKeys } from "@/services/consent.service";
import { useChatDraftStore } from "@/stores/useChatDraftStore";
import { useChatStreamStore } from "@/stores/useChatStreamStore";

// createChatSession goes through axios, whose errors are not ApiError.
function consentRequired(err: unknown): boolean {
  return getErrorMessage(err) === API_ERROR_MESSAGES.llm_consent_required;
}

export default function ChatPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const ask = useChatStreamStore((s) => s.ask);
  // Read only: StrictMode runs the initializer twice, so the effect clears the store.
  const [draft] = useState(() => useChatDraftStore.getState().draft);
  const [assignmentId, setAssignmentId] = useState<string | null>(draft?.assignmentId ?? null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false); // blocks a second send before the first state update lands

  useEffect(() => useChatDraftStore.getState().clearDraft(), []);

  const assignments = useQuery({
    queryKey: assignmentKeys.list({ status: "open" }),
    queryFn: fetchOpenAssignments,
  });

  const noneOpen = assignments.isSuccess && assignments.data.length === 0;
  const reason = creating
    ? "Đang tạo phiên…"
    : noneOpen
    ? "Chưa có bài tập lớn nào đang mở."
    : assignmentId === null
      ? "Chọn một bài tập lớn để bắt đầu."
      : null;

  // Resolves to false when no question went out, so the composer keeps the draft.
  const send = async (question: string): Promise<boolean> => {
    if (busy.current || !assignmentId) return false;
    busy.current = true;
    setCreating(true);
    setError(null);
    try {
      const session = await createChatSession(assignmentId);
      ask(session._id, question, () => {
        void queryClient.invalidateQueries({ queryKey: chatKeys.messages(session._id) });
        void queryClient.invalidateQueries({ queryKey: chatKeys.sessions() });
      });
      void queryClient.invalidateQueries({ queryKey: chatKeys.sessions() });
      router.push(`/chat/${session._id}`);
      return true;
    } catch (err) {
      if (consentRequired(err)) {
        void queryClient.invalidateQueries({ queryKey: consentKeys.llm() });
      }
      setError(getErrorMessage(err));
      return false;
    } finally {
      busy.current = false;
      setCreating(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-80px)] gap-6 bg-[#F0F2F5] p-3 lg:p-5">
      <aside className="hidden w-72 flex-col overflow-hidden rounded-[2rem] border border-slate-700/50 bg-[#1E293B] shadow-2xl lg:flex">
        <ChatSidebar />
      </aside>

      <main className="relative flex flex-1 flex-col overflow-hidden rounded-[2rem] border border-gray-100 bg-white shadow-sm">
        <header className="flex min-h-16 shrink-0 flex-wrap items-center gap-2 border-b px-6 py-3">
          <ChatHistoryDrawer />
          <h2 className="min-w-0 flex-1 text-sm font-bold tracking-wide uppercase text-gray-700">
            Trợ lý hỗ trợ bài tập
          </h2>
          <Select value={assignmentId ?? undefined} onValueChange={setAssignmentId}>
            <SelectTrigger
              className="min-h-9 w-full min-w-0 text-left whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none max-sm:order-last sm:w-fit sm:max-w-72"
              aria-label="Bài tập lớn"
            >
              <SelectValue placeholder="Chọn bài tập lớn" />
            </SelectTrigger>
            <SelectContent>
              {assignments.data?.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.courseName} · {a.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <NotificationBell />
        </header>

        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-gray-600">
          {assignments.isPending && <p>Đang tải danh sách bài tập lớn…</p>}
          {assignments.isError && (
            <Alert variant="destructive" className="max-w-xl">
              <AlertDescription className="flex flex-col items-start gap-2">
                {getErrorMessage(assignments.error)}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void assignments.refetch()}
                >
                  Thử lại
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {assignments.isSuccess && !noneOpen && (
            <p>Chọn bài tập lớn phía trên rồi đặt câu hỏi về đề bài.</p>
          )}
          {error && (
            <Alert variant="destructive" className="max-w-xl">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="min-h-0 overflow-y-auto border-t p-4">
          <ChatPanel
            session={null}
            extraDisabledReason={
              assignments.isError
                ? "Không tải được danh sách bài tập lớn."
                : assignments.isSuccess
                  ? reason
                  : "Đang tải…"
            }
            streaming={false}
            saving={false}
            onSend={send}
            onStop={() => {}}
            initialValue={draft?.question}
          />
          <p className="mt-3 text-center text-[11px] font-medium italic text-gray-400">
            AI có thể mắc sai sót, vui lòng xác thực lại thông tin quan trọng!
          </p>
        </div>
      </main>
    </div>
  );
}
