"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import type { NotificationView } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { notificationText } from "@/lib/notification-text";
import { escalationKeys } from "@/services/escalation.keys";
import { notificationKeys, notificationsQueryOptions } from "@/services/notification.keys";
import { markNotificationRead } from "@/services/notification.service";
import { UserMarkdown } from "./AnswerMarkdown";

const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  dateStyle: "short",
  timeStyle: "short",
});

function NotificationItem({
  notification: n,
  busy,
  onOpenSession,
  onSeen,
}: {
  notification: NotificationView;
  busy: boolean;
  onOpenSession: (sessionId: string) => void;
  onSeen: () => void;
}) {
  return (
    <li className="flex flex-col items-start gap-2 border-b pb-4 text-sm last:border-b-0">
      {n.kind === "escalation_resolved" ? (
        <button
          type="button"
          className="rounded-sm text-left font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
          disabled={busy}
          onClick={() => onOpenSession(n.payload.sessionId)}
        >
          {notificationText(n)}
        </button>
      ) : (
        <p className="font-medium">{notificationText(n)}</p>
      )}
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <time dateTime={n.createdAt}>{dateFormat.format(new Date(n.createdAt))}</time>
        {n.readAt === null && <Badge variant="secondary">Mới</Badge>}
      </p>
      {n.kind === "escalation_resolved" && n.payload.faq && (
        <div className="flex w-full min-w-0 flex-col gap-1 break-words">
          <p className="text-muted-foreground">{n.payload.faq.question}</p>
          <UserMarkdown text={n.payload.faq.answer} />
        </div>
      )}
      {n.kind === "escalation_resolved" && n.payload.note && (
        <div className="w-full min-w-0 break-words">
          <UserMarkdown text={n.payload.note} />
        </div>
      )}
      {n.kind === "spec_updated" && n.payload.changeSummary && (
        <div className="w-full min-w-0 break-words">
          <UserMarkdown text={n.payload.changeSummary} />
        </div>
      )}
      {n.kind === "spec_updated" && n.readAt === null && (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onSeen}>
          Đã xem
        </Button>
      )}
    </li>
  );
}

export function NotificationBell() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const unread = useQuery(notificationsQueryOptions(true));
  // Read ones stay listed, so a student can find an answer again.
  const list = useQuery({ ...notificationsQueryOptions(false), enabled: open });
  const markRead = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    // Not returned: opening the conversation must not wait for the lists to load again.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    },
  });

  const openSession = (n: NotificationView, sessionId: string) => {
    const go = () => {
      setOpen(false);
      // The page may already show this session with the escalation still open.
      void queryClient.invalidateQueries({ queryKey: escalationKeys.session(sessionId) });
      router.push(`/chat/${sessionId}`);
    };
    if (n.readAt !== null) return go();
    // A failed mark leaves the item unread; it must not keep the student from the answer.
    markRead.mutate(n.id, { onSettled: go });
  };

  const count = unread.data?.length ?? 0;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="relative"
          aria-label={count > 0 ? `${count} thông báo chưa đọc` : "Thông báo"}
        >
          <BellIcon aria-hidden="true" />
          {count > 0 && (
            <Badge variant="destructive" className="absolute -top-1 -right-1 px-1.5">
              {count}
            </Badge>
          )}
        </Button>
      </SheetTrigger>
      {/* above the app header, sticky at z-[1000] */}
      <SheetContent side="right" className="z-[1001]">
        <SheetHeader>
          <SheetTitle>Thông báo</SheetTitle>
          <SheetDescription>Trả lời của giảng viên và cập nhật đề bài</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          {markRead.isError && (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription>{getErrorMessage(markRead.error)}</AlertDescription>
            </Alert>
          )}
          {list.isPending ? (
            <div className="flex flex-col gap-3" role="status" aria-label="Đang tải thông báo">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : list.isError ? (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-col items-start gap-2">
                {getErrorMessage(list.error)}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void list.refetch()}
                >
                  Thử lại
                </Button>
              </AlertDescription>
            </Alert>
          ) : list.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Bạn chưa có thông báo nào.</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {list.data.map((n) => (
                <NotificationItem
                  key={n.id}
                  notification={n}
                  busy={markRead.isPending}
                  onOpenSession={(sessionId) => openSession(n, sessionId)}
                  onSeen={() => markRead.mutate(n.id)}
                />
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
