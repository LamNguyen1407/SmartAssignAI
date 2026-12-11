import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ChatMessageDto, FinalEvent } from "@/interface/chat.interface";
import type { StreamState } from "@/stores/useChatStreamStore";
import { ChatThread } from "./ChatThread";

const base: StreamState = {
  question: "q",
  phase: "streaming",
  steps: [],
  text: "",
  final: null,
  error: null,
};

const history: ChatMessageDto[] = [
  { _id: "m1", type: "user", content: "câu hỏi cũ", createdAt: "2026-12-11T00:00:00Z" },
  {
    _id: "m2",
    type: "assistant",
    content: "trả lời cũ",
    createdAt: "2026-12-11T00:00:01Z",
    status: "answered",
    citations: [],
  },
];

describe("ChatThread", () => {
  it("shows the history and the concatenated deltas of a running stream", () => {
    render(
      <ChatThread
        messages={history}
        stream={{ ...base, text: "Xin " + "chào" }}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText("câu hỏi cũ")).toBeInTheDocument();
    expect(screen.getByText("trả lời cũ")).toBeInTheDocument();
    expect(screen.getByText("Xin chào")).toBeInTheDocument();
    expect(screen.getByText("q")).toBeInTheDocument();
  });

  it("drops the stream copy once the history holds final.messageId", () => {
    const final = {
      status: "answered",
      answer: "trả lời cũ",
      citations: [],
      messageId: "m2",
      userMessageId: "m1",
    } as unknown as FinalEvent;
    render(
      <ChatThread
        messages={history}
        stream={{ ...base, phase: "done", text: "trả lời cũ", final }}
        onRetry={() => {}}
      />,
    );
    expect(screen.getAllByText("AI")).toHaveLength(1);
    expect(screen.getAllByText("trả lời cũ")).toHaveLength(1);
  });

  it("offers Thử lại for a retryable error and calls onRetry once", async () => {
    const onRetry = vi.fn();
    render(
      <ChatThread
        messages={[]}
        stream={{
          ...base,
          phase: "error",
          error: { code: "upstream_incomplete", message: "Câu trả lời bị ngắt giữa chừng", retryable: true },
        }}
        onRetry={onRetry}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Câu trả lời bị ngắt giữa chừng");
  });

  it("has no Thử lại for a non-retryable error", () => {
    render(
      <ChatThread
        messages={[]}
        stream={{
          ...base,
          phase: "error",
          error: { code: "session_busy", message: "Đợi xong rồi hỏi tiếp", retryable: false },
        }}
        onRetry={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Thử lại" })).not.toBeInTheDocument();
  });

  it("marks a stopped answer as not saved", () => {
    render(<ChatThread messages={[]} stream={{ ...base, phase: "stopped" }} onRetry={() => {}} />);
    expect(screen.getByText("Đã dừng — câu này không được lưu")).toBeInTheDocument();
  });
});
