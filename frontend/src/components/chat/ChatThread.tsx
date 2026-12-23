"use client";

import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Marker, MarkerContent } from "@/components/ui/marker";
import { Message, MessageContent } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import type { ChatMessageDto } from "@/interface/chat.interface";
import type { StreamState } from "@/stores/useChatStreamStore";
import { AssistantMessage } from "./AssistantMessage";

function UserMessage({ text }: { text: string }) {
  return (
    <Message align="end">
      <MessageContent>
        <Bubble variant="default" align="end">
          <BubbleContent className="whitespace-pre-wrap">{text}</BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

// `retryDisabled`: an error can arrive before the response body ends; until then
// the store refuses a new ask for this session.
// `renderActions`: only for stored answers; a running one has no message id yet.
export function ChatThread({
  messages,
  stream,
  retryDisabled,
  onRetry,
  renderActions,
}: {
  messages: ChatMessageDto[];
  stream: StreamState | undefined;
  retryDisabled: boolean;
  onRetry: () => void;
  renderActions?: (m: ChatMessageDto) => ReactNode;
}) {
  // G5: once the refreshed history holds the final message, the store copy is hidden.
  const settled =
    stream?.final != null && messages.some((m) => m._id === stream.final?.messageId);
  const live = stream && !settled ? stream : undefined;

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller>
        <MessageScrollerViewport>
          <MessageScrollerContent className="mx-auto w-full max-w-3xl p-4">
            {/* A stopped or failed first answer stores nothing (both messages are saved at final). */}
            {messages.length === 0 && !live && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Chưa có tin nhắn nào trong cuộc hội thoại này.
              </p>
            )}
            {messages.map((m) => (
              <MessageScrollerItem
                key={m._id}
                messageId={m._id}
                scrollAnchor={m.type === "user"}
              >
                {m.type === "user" ? (
                  <UserMessage text={m.content} />
                ) : (
                  <AssistantMessage
                    text={m.content}
                    status={m.status}
                    citations={m.citations ?? []}
                    steps={[]}
                    streaming={false}
                    actions={renderActions?.(m)}
                  />
                )}
              </MessageScrollerItem>
            ))}
            {live && (
              <MessageScrollerItem messageId="live-question" scrollAnchor>
                <UserMessage text={live.question} />
              </MessageScrollerItem>
            )}
            {live && live.phase !== "stopped" && live.phase !== "error" && (
              <MessageScrollerItem messageId="live-answer">
                <AssistantMessage
                  text={live.text}
                  status={live.final?.status}
                  citations={live.final?.citations ?? []}
                  steps={live.steps}
                  streaming={live.phase === "streaming"}
                />
              </MessageScrollerItem>
            )}
            {live?.phase === "error" && live.error && (
              <MessageScrollerItem messageId="live-error">
                <Alert variant="destructive">
                  <AlertDescription className="flex flex-col items-start gap-2">
                    {live.error.message}
                    {live.error.retryable && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={retryDisabled}
                        onClick={onRetry}
                      >
                        Thử lại
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              </MessageScrollerItem>
            )}
            {live?.phase === "stopped" && (
              <MessageScrollerItem messageId="live-stopped">
                <Marker variant="separator">
                  <MarkerContent>Đã dừng — câu này không được lưu</MarkerContent>
                </Marker>
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
