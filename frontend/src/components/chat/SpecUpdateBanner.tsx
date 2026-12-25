"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { NotificationView } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { notificationText } from "@/lib/notification-text";
import { notificationKeys, notificationsQueryOptions } from "@/services/notification.keys";
import { markNotificationRead } from "@/services/notification.service";
import { UserMarkdown } from "./AnswerMarkdown";

type SpecUpdate = Extract<NotificationView, { kind: "spec_updated" }>;

// A failed read shows nothing here; the bell in the header reports it.
export function SpecUpdateBanner({ assignmentId }: { assignmentId: string }) {
  const queryClient = useQueryClient();
  const unread = useQuery(notificationsQueryOptions(true));
  const markRead = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
  });

  // The list is newest first (K21).
  const update = unread.data?.find(
    (n): n is SpecUpdate => n.kind === "spec_updated" && n.assignmentId === assignmentId,
  );
  if (!update) return null;

  return (
    <Alert role="status" className="m-4 mb-0 w-auto shrink-0 grid-cols-[0_minmax(0,1fr)]">
      <AlertTitle>{notificationText(update)}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        {update.payload.changeSummary && (
          <div className="max-h-40 w-full min-w-0 overflow-y-auto break-words">
            <UserMarkdown text={update.payload.changeSummary} />
          </div>
        )}
        {markRead.isError && <p className="text-destructive">{getErrorMessage(markRead.error)}</p>}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={markRead.isPending}
          onClick={() => markRead.mutate(update.id)}
        >
          Đã xem
        </Button>
      </AlertDescription>
    </Alert>
  );
}
