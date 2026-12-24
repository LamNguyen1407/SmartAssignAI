"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2Icon, MessageCircleQuestionIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { AnswerStatus } from "@/interface/chat.interface";
import type { EscalationStatus, EscalationStudentView } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { escalationKeys } from "@/services/escalation.keys";
import { escalateMessage } from "@/services/message.service";

const NOTICES = [
  "Câu hỏi này và câu trả lời của bot sẽ được gửi cho giảng viên, không kèm tên bạn.",
  "Giảng viên có thể dùng câu hỏi, có hoặc không chỉnh sửa, làm mục FAQ cho cả lớp, không kèm tên bạn.",
  "Câu đã gửi vẫn được giữ lại sau khi bạn xoá cuộc hội thoại.",
  "Nếu câu hỏi có tên, mã số sinh viên, email hay số điện thoại, đừng gửi: hãy đặt lại câu hỏi không có thông tin đó.",
];

const SENT_LABELS: Record<EscalationStatus, string> = {
  open: "Đã gửi cho giảng viên",
  answered: "Giảng viên đã trả lời",
  closed: "Giảng viên đã xem",
};

export function EscalateDialog({
  messageId,
  sessionId,
  status,
  escalation,
}: {
  messageId: string;
  sessionId: string;
  status: AnswerStatus;
  escalation?: EscalationStudentView;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const sending = useRef(false); // blocks a second click before isPending reaches the button

  const escalate = useMutation({
    // Offline, the default would wait for the network and leave the dialog stuck.
    networkMode: "always",
    mutationFn: () => escalateMessage(messageId),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: escalationKeys.session(sessionId) });
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const sent = escalation ?? escalate.data;
  const invited = status === "not_in_spec" || status === "low_confidence";

  return (
    // Closing would not stop the request, and would hide its error.
    <AlertDialog open={open} onOpenChange={(next) => !escalate.isPending && setOpen(next)}>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={invited ? "default" : "ghost"}
          disabled={escalate.isPending || sent !== undefined}
        >
          <MessageCircleQuestionIcon data-icon="inline-start" aria-hidden="true" />
          {sent ? SENT_LABELS[sent.status] : "Hỏi giảng viên"}
        </Button>
      </AlertDialogTrigger>
      {/* above the app header, sticky at z-[1000] */}
      <AlertDialogContent className="z-[1001]">
        <AlertDialogHeader>
          <AlertDialogTitle>Gửi câu hỏi này cho giảng viên?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-left">
              {NOTICES.map((notice) => (
                <li key={notice}>{notice}</li>
              ))}
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {escalate.isError && (
          <Alert variant="destructive">
            <AlertDescription>{getErrorMessage(escalate.error)}</AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={escalate.isPending}>Huỷ</AlertDialogCancel>
          <AlertDialogAction
            disabled={escalate.isPending}
            onClick={(event) => {
              event.preventDefault(); // stay open until the request ends, to show an error here
              if (sending.current) return;
              sending.current = true;
              escalate.mutate();
            }}
          >
            {escalate.isPending && (
              <Loader2Icon data-icon="inline-start" aria-hidden="true" className="animate-spin" />
            )}
            Gửi cho giảng viên
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
