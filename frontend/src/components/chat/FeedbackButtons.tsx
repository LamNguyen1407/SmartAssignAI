"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ChatMessageDto } from "@/interface/chat.interface";
import type { FeedbackRating, MessageFeedback } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { charCount } from "@/lib/text-length";
import { chatKeys } from "@/services/chat.keys";
import { sendFeedback } from "@/services/message.service";

const reasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .refine((v) => charCount(v) <= 500, "Lý do dài tối đa 500 ký tự.")
    .optional(),
});
type ReasonForm = z.infer<typeof reasonSchema>;

export function FeedbackButtons({
  messageId,
  sessionId,
  current,
}: {
  messageId: string;
  sessionId: string;
  current?: MessageFeedback;
}) {
  const queryClient = useQueryClient();
  const reasonId = useId();
  const [asking, setAsking] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ReasonForm>({
    resolver: zodResolver(reasonSchema),
    values: { reason: current?.reason ?? "" },
  });

  const send = useMutation({
    mutationFn: (body: { rating: FeedbackRating; reason?: string }) =>
      sendFeedback(messageId, body),
    onSuccess: ({ feedback }) => {
      queryClient.setQueryData<ChatMessageDto[]>(chatKeys.messages(sessionId), (messages) =>
        messages?.map((m) => (m._id === messageId ? { ...m, feedback } : m)),
      );
      setAsking(false);
    },
  });

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex gap-1">
        <Button
          type="button"
          size="sm"
          variant={current?.rating === "correct" ? "secondary" : "ghost"}
          aria-pressed={current?.rating === "correct"}
          disabled={send.isPending}
          onClick={() => {
            setAsking(false);
            send.mutate({ rating: "correct" });
          }}
        >
          <ThumbsUpIcon data-icon="inline-start" aria-hidden="true" />
          Đúng
        </Button>
        <Button
          type="button"
          size="sm"
          variant={current?.rating === "wrong" ? "secondary" : "ghost"}
          aria-pressed={current?.rating === "wrong"}
          aria-expanded={asking}
          disabled={send.isPending}
          onClick={() => setAsking((shown) => !shown)}
        >
          <ThumbsDownIcon data-icon="inline-start" aria-hidden="true" />
          Sai
        </Button>
      </div>
      {asking && (
        <form
          className="flex flex-col items-start gap-2"
          onSubmit={handleSubmit(({ reason }) =>
            send.mutate({ rating: "wrong", ...(reason ? { reason } : {}) }),
          )}
        >
          <Label htmlFor={reasonId}>Lý do (không bắt buộc)</Label>
          <Textarea
            id={reasonId}
            autoComplete="off"
            aria-invalid={errors.reason !== undefined}
            aria-describedby={errors.reason ? `${reasonId}-error` : undefined}
            {...register("reason")}
          />
          {errors.reason && (
            <p id={`${reasonId}-error`} className="text-sm text-destructive">
              {errors.reason.message}
            </p>
          )}
          <Button type="submit" size="sm" variant="outline" disabled={send.isPending}>
            Gửi
          </Button>
        </form>
      )}
      {send.isError && (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(send.error)}
        </p>
      )}
    </div>
  );
}
