import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageDto, FinalEvent } from "@/interface/chat.interface";
import { useChatStreamStore, type StreamState } from "@/stores/useChatStreamStore";
import { readFixture } from "@/test/fixtures";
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

// Runs a question through the real store and service against a 429 body.
async function streamAfter429(fixture: string): Promise<StreamState> {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(readFixture(fixture), { status: 429 })),
  );
  await new Promise<void>((settled) => useChatStreamStore.getState().ask("s1", "q", settled));
  return useChatStreamStore.getState().streams.s1;
}

afterEach(() => {
  vi.unstubAllGlobals();
  useChatStreamStore.setState({ streams: {}, inFlight: {} });
});

describe("ChatThread", () => {
  it("shows the history and the concatenated deltas of a running stream", () => {
    render(
      <ChatThread
        messages={history}
        stream={{ ...base, text: "Xin " + "chào" }}
        retryDisabled={false}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText("câu hỏi cũ")).toBeInTheDocument();
    expect(screen.getByText("trả lời cũ")).toBeInTheDocument();
    expect(screen.getByText("Xin chào")).toBeInTheDocument();
    expect(screen.getByText("q")).toBeInTheDocument();
  });

  it("gives actions to the stored answers only, not to questions or the running answer", () => {
    render(
      <ChatThread
        messages={history}
        stream={{ ...base, text: "đang viết" }}
        retryDisabled={false}
        onRetry={() => {}}
        renderActions={(m) => <button type="button">hành động {m._id}</button>}
      />,
    );
    expect(screen.getByText("đang viết")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /hành động/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "hành động m2" })).toBeInTheDocument();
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
        retryDisabled={false}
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
        retryDisabled={false}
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
        retryDisabled={false}
        onRetry={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Thử lại" })).not.toBeInTheDocument();
  });

  it("says when to ask again after the daily quota, without Thử lại", async () => {
    const stream = await streamAfter429("quota-exceeded.json");
    render(<ChatThread messages={[]} stream={stream} retryDisabled={false} onRetry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("00:00 ngày 12/12");
    expect(screen.queryByRole("button", { name: "Thử lại" })).not.toBeInTheDocument();
  });

  it("offers Thử lại after a per-IP limit", async () => {
    const stream = await streamAfter429("ip-rate-limited.json");
    render(<ChatThread messages={[]} stream={stream} retryDisabled={false} onRetry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("đợi khoảng một phút");
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  // A session whose first answer was stopped or failed has no stored message.
  it("says the conversation is empty when there is no message and no stream", () => {
    render(
      <ChatThread messages={[]} stream={undefined} retryDisabled={false} onRetry={() => {}} />,
    );
    expect(
      screen.getByText("Chưa có tin nhắn nào trong cuộc hội thoại này."),
    ).toBeInTheDocument();
  });

  it("does not say the conversation is empty while a first answer streams", () => {
    render(<ChatThread messages={[]} stream={base} retryDisabled={false} onRetry={() => {}} />);
    expect(
      screen.queryByText("Chưa có tin nhắn nào trong cuộc hội thoại này."),
    ).not.toBeInTheDocument();
  });

  it("marks a stopped answer as not saved", () => {
    render(
      <ChatThread
        messages={[]}
        stream={{ ...base, phase: "stopped" }}
        retryDisabled={false}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText("Đã dừng — câu này không được lưu")).toBeInTheDocument();
  });
});
