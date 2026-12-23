"use client";

import { useState } from "react";
import { SendIcon, SquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const MAX_CODE_POINTS = 2000; // same counting as backend M1f F2

// `saving`: the answer is shown but the request is still open (the server is storing
// the conversation memory and holds the session lock); the draft stays editable.
// `onSend` reports whether the question went out; the draft is cleared only then,
// so a failed session creation on the new-chat page does not lose it.
export function ChatComposer({
  disabled,
  disabledReason,
  streaming,
  saving,
  onSend,
  onStop,
  initialValue,
}: {
  disabled: boolean;
  disabledReason: string | null;
  streaming: boolean;
  saving: boolean;
  onSend: (question: string) => boolean | Promise<boolean>;
  onStop: () => void;
  initialValue?: string;
}) {
  const [value, setValue] = useState(initialValue ?? "");
  const trimmed = value.trim();
  const length = Array.from(trimmed).length;
  const tooLong = length > MAX_CODE_POINTS;
  const canSend = !disabled && !streaming && !saving && length >= 1 && !tooLong;

  const send = async () => {
    if (!canSend) return;
    if (await onSend(trimmed)) setValue("");
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-1">
      {disabled && disabledReason && (
        <p className="text-sm text-muted-foreground">{disabledReason}</p>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          aria-label="Câu hỏi"
          value={value}
          disabled={disabled}
          placeholder="Hỏi về đề bài…"
          className="max-h-48 min-h-12"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {streaming ? (
          <Button type="button" variant="outline" onClick={onStop}>
            <SquareIcon /> Dừng
          </Button>
        ) : null}
        <Button type="button" aria-label="Gửi" disabled={!canSend} onClick={() => void send()}>
          <SendIcon />
        </Button>
      </div>
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span role="status">{saving ? "Đang lưu cuộc hội thoại…" : null}</span>
        <span className={cn(tooLong && "text-destructive")}>
          {length}/{MAX_CODE_POINTS}
        </span>
      </div>
    </div>
  );
}
