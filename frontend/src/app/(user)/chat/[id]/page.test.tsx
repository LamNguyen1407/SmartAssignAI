import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as chat from "@/services/chat.service";
import ChatDetailPage from "./page";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "s1" }) }));
vi.mock("@/components/chat/ChatSidebar", () => ({ default: () => null }));
vi.mock("@/components/chat/ChatPanel", () => ({
  ChatPanel: ({ extraDisabledReason }: { extraDisabledReason: string | null }) => (
    <div data-testid="panel">{extraDisabledReason ?? "enabled"}</div>
  ),
}));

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
