"use client";

import { useState } from "react";
import { SendIcon, SquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const MAX_CODE_POINTS = 2000; // same counting as backend M1f F2

export function ChatComposer({
  disabled,
  disabledReason,
  streaming,
  onSend,
  onStop,
}: {
  disabled: boolean;
  disabledReason: string | null;
  streaming: boolean;
  onSend: (question: string) => void;
  onStop: () => void;
}) {
  const [value, setValue] = useState("");
  const trimmed = value.trim();
  const length = Array.from(trimmed).length;
  const tooLong = length > MAX_CODE_POINTS;
  const canSend = !disabled && !streaming && length >= 1 && !tooLong;

  const send = () => {
    if (!canSend) return;
    onSend(trimmed);
    setValue("");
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
              send();
            }
          }}
        />
        {streaming ? (
          <Button type="button" variant="outline" onClick={onStop}>
            <SquareIcon /> Dừng
          </Button>
        ) : null}
        <Button type="button" aria-label="Gửi" disabled={!canSend} onClick={send}>
          <SendIcon />
        </Button>
      </div>
      <span
        className={cn(
          "self-end text-xs text-muted-foreground",
          tooLong && "text-destructive",
        )}
      >
        {length}/{MAX_CODE_POINTS}
      </span>
    </div>
  );
}
