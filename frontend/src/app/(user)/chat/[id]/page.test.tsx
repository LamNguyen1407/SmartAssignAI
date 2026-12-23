import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatStreamEvent } from "@/interface/chat.interface";
import { createSseParser } from "@/lib/sse";
import * as chat from "@/services/chat.service";
import * as messageService from "@/services/message.service";
import * as notifications from "@/services/notification.service";
import { useChatStreamStore } from "@/stores/useChatStreamStore";
import { readFixture } from "@/test/fixtures";
import ChatDetailPage from "./page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "s1" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/chat/ChatSidebar", () => ({ default: () => null }));
vi.mock("@/components/chat/ChatPanel", () => ({
  ChatPanel: ({
    extraDisabledReason,
    streaming,
    saving,
    onSend,
  }: {
    extraDisabledReason: string | null;
    streaming: boolean;
    saving: boolean;
    onSend: (q: string) => void;
  }) => (
    <div data-testid="panel" data-streaming={String(streaming)} data-saving={String(saving)}>
      {extraDisabledReason ?? "enabled"}
      <button type="button" onClick={() => onSend("hỏi")}>
        gửi thử
      </button>
    </div>
  ),
}));

const f6Events: ChatStreamEvent[] = createSseParser()
  .push(readFixture("chat-stream.sse"))
  .map((fr) => ({ event: fr.event, data: JSON.parse(fr.data) }) as ChatStreamEvent);

beforeEach(() => {
  useChatStreamStore.getState().stop("s1");
  useChatStreamStore.setState({ streams: {}, inFlight: {} });
  vi.spyOn(messageService, "fetchSessionEscalations").mockResolvedValue([]);
  vi.spyOn(notifications, "fetchNotifications").mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

const session = {
  _id: "s1",
  courseId: { _id: "c1", name: "Môn A" },
  userId: "u1",
  title: "t",
  createdAt: "",
  updatedAt: "",
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <ChatDetailPage />
    </QueryClientProvider>,
  );
}

describe("ChatDetailPage error states", () => {
  it("shows an Alert with Thử lại when the messages query fails, and retries", async () => {
    vi.spyOn(chat, "fetchChatSessionById").mockResolvedValue({ data: session } as never);
    const messages = vi.spyOn(chat, "getMessagesBySession").mockRejectedValue(new Error("down"));
    renderPage();
    const retry = await screen.findByRole("button", { name: "Thử lại" });
    await userEvent.click(retry);
    expect(messages).toHaveBeenCalledTimes(2);
  });

  it("shows an Alert with Thử lại and an error reason when the session query fails with a non-404", async () => {
    const fetchSession = vi
      .spyOn(chat, "fetchChatSessionById")
      .mockRejectedValue(new Error("down"));
    vi.spyOn(chat, "getMessagesBySession").mockResolvedValue({ data: [] } as never);
    renderPage();
    const retry = await screen.findByRole("button", { name: "Thử lại" });
    expect(screen.getByTestId("panel")).not.toHaveTextContent("Đang tải");
    expect(screen.getByTestId("panel")).not.toHaveTextContent("enabled");
    const before = fetchSession.mock.calls.length;
    await userEvent.click(retry);
    await waitFor(() => expect(fetchSession.mock.calls.length).toBeGreaterThan(before));
  });
});

describe("ChatDetailPage retry", () => {
  // The store ignores ask while the previous body is open, so a click then would do nothing.
  it("keeps Thử lại disabled until the body of the failed request ends", async () => {
    vi.spyOn(chat, "fetchChatSessionById").mockResolvedValue({ data: session } as never);
    vi.spyOn(chat, "getMessagesBySession").mockResolvedValue({ data: [] } as never);
    let finish: () => void = () => {};
    const stream = vi
      .spyOn(chat, "streamMessage")
      .mockImplementationOnce(async (_id, _q, { onEvent }) => {
        onEvent({
          event: "error",
          data: { code: "upstream_incomplete", message: "", retryable: true },
        });
        await new Promise<void>((r) => {
          finish = r;
        });
      })
      .mockImplementation(() => new Promise<void>(() => {}));
    renderPage();
    const panel = screen.getByTestId("panel");
    await waitFor(() => expect(panel).toHaveTextContent("enabled"));

    await userEvent.click(screen.getByRole("button", { name: "gửi thử" }));
    const retry = await screen.findByRole("button", { name: "Thử lại" });
    expect(retry).toBeDisabled();

    await act(async () => finish());
    await waitFor(() => expect(retry).toBeEnabled());
    await userEvent.click(retry);
    expect(stream).toHaveBeenCalledTimes(2);
  });
});

describe("ChatDetailPage after final", () => {
  // The backend holds the session lock until the body ends (it reads `memory` after
  // `final`, K9 + M1f F13); sending before that would get 409 session_busy.
  it("refetches history at final and keeps the composer saving until the body ends", async () => {
    vi.spyOn(chat, "fetchChatSessionById").mockResolvedValue({ data: session } as never);
    const saved = [
      { _id: "665f00000000000000000703", type: "user", content: "hỏi", createdAt: "" },
      { _id: "665f00000000000000000704", type: "assistant", content: "đáp", createdAt: "" },
    ];
    const messages = vi
      .spyOn(chat, "getMessagesBySession")
      .mockResolvedValueOnce({ data: [] } as never)
      .mockResolvedValue({ data: saved } as never);
    let finish: () => void = () => {};
    vi.spyOn(chat, "streamMessage").mockImplementation(async (_id, _q, { onEvent }) => {
      f6Events.forEach(onEvent);
      await new Promise<void>((r) => {
        finish = r;
      });
    });
    renderPage();
    const panel = screen.getByTestId("panel");
    await waitFor(() => expect(panel).toHaveTextContent("enabled"));

    await userEvent.click(screen.getByRole("button", { name: "gửi thử" }));
    await waitFor(() => expect(messages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("đáp")).toBeInTheDocument();
    expect(useChatStreamStore.getState().streams.s1).toBeUndefined();
    expect(panel).toHaveAttribute("data-streaming", "false");
    expect(panel).toHaveAttribute("data-saving", "true");

    await act(async () => finish());
    await waitFor(() => expect(panel).toHaveAttribute("data-saving", "false"));
  });
});

describe("ChatDetailPage answer actions", () => {
  it("offers feedback and Hỏi giảng viên on a stored answer of this session", async () => {
    vi.spyOn(chat, "fetchChatSessionById").mockResolvedValue({ data: session } as never);
    vi.spyOn(chat, "getMessagesBySession").mockResolvedValue({
      data: [
        { _id: "m1", type: "user", content: "hỏi", createdAt: "" },
        { _id: "m2", type: "assistant", content: "đáp", createdAt: "", status: "not_in_spec" },
        { _id: "m3", type: "assistant", content: "đáp cũ", createdAt: "" },
      ],
    } as never);
    renderPage();
    expect(await screen.findAllByRole("button", { name: "Hỏi giảng viên" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Đúng" })).toHaveLength(1);
    expect(messageService.fetchSessionEscalations).toHaveBeenCalledWith("s1");
  });
});

// Students on a phone must find the bell: it may not sit inside a part that is
// hidden below some width.
function expectVisibleBell(bell: HTMLElement) {
  const main = screen.getByRole("main");
  for (let el: HTMLElement | null = bell; el && el !== main; el = el.parentElement) {
    expect(el.className).not.toMatch(/(^|\s)(\S+:)?hidden(\s|$)/);
  }
}

describe("ChatDetailPage notifications", () => {
  it("has the bell in the header at every width", async () => {
    vi.spyOn(chat, "fetchChatSessionById").mockResolvedValue({ data: session } as never);
    vi.spyOn(chat, "getMessagesBySession").mockResolvedValue({ data: [] } as never);
    renderPage();
    const header = within(screen.getByRole("main")).getByRole("heading", { level: 2 }).parentElement!;
    expectVisibleBell(within(header).getByRole("button", { name: "Thông báo" }));
  });

  it("announces a spec update of the session's assignment only", async () => {
    const update = (id: string, assignmentId: string, version: number) => ({
      id,
      kind: "spec_updated" as const,
      assignmentId,
      createdAt: "2026-12-11T07:00:00.000Z",
      readAt: null,
      payload: { documentId: "d", version, changeSummary: null },
    });
    vi.mocked(notifications.fetchNotifications).mockResolvedValue([
      update("n1", "other", 9),
      update("n2", "a1", 2),
    ]);
    vi.spyOn(chat, "fetchChatSessionById").mockResolvedValue({
      data: { ...session, assignmentId: { _id: "a1", title: "Bài 1", status: "open" } },
    } as never);
    vi.spyOn(chat, "getMessagesBySession").mockResolvedValue({ data: [] } as never);
    renderPage();
    expect(await screen.findByText("Đề đã cập nhật lên phiên bản 2")).toBeInTheDocument();
    expect(screen.queryByText("Đề đã cập nhật lên phiên bản 9")).not.toBeInTheDocument();
  });
});
