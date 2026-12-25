import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { AssignmentView } from "@/interface/assignment.interface";
import * as assignments from "@/services/assignment.service";
import * as chat from "@/services/chat.service";
import * as notifications from "@/services/notification.service";
import { useChatDraftStore } from "@/stores/useChatDraftStore";
import { readJsonFixture } from "@/test/fixtures";
import ChatPage from "./page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/chat/ChatSidebar", () => ({ default: () => null }));

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");

// The Radix Select calls these, and jsdom does not implement them.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  vi.spyOn(notifications, "fetchNotifications").mockResolvedValue([]);
  // ChatPanel reads the LLM consent.
  vi.spyOn(axiosClient, "get").mockResolvedValue({
    data: { consentedAt: "2026-12-11T00:00:00Z", version: 1 },
  } as never);
});
afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <ChatPage />
      </QueryClientProvider>
    </StrictMode>,
  );
}

describe("ChatPage open assignments", () => {
  it("when the list fails, shows the error with Thử lại and no loading text", async () => {
    vi.spyOn(assignments, "fetchOpenAssignments").mockRejectedValue(new Error("down"));
    renderPage();
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    expect(await screen.findByRole("button", { name: "Thử lại" })).toBeInTheDocument();
    expect(screen.getByText("Không tải được danh sách bài tập lớn.")).toBeInTheDocument();
    expect(screen.queryByText(/Đang tải/)).not.toBeInTheDocument();
  });

  it("when no assignment is open, says so once", async () => {
    vi.spyOn(assignments, "fetchOpenAssignments").mockResolvedValue([]);
    renderPage();
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    expect(await screen.findAllByText("Chưa có bài tập lớn nào đang mở.")).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Câu hỏi" })).toBeDisabled();
  });
});

describe("ChatPage sending", () => {
  it("keeps the typed question when the session cannot be created", async () => {
    vi.spyOn(assignments, "fetchOpenAssignments").mockResolvedValue([f8]);
    const create = vi.spyOn(chat, "createChatSession").mockRejectedValue(new Error("down"));
    renderPage();
    await userEvent.click(await screen.findByRole("combobox", { name: "Bài tập lớn" }));
    await userEvent.click(await screen.findByRole("option", { name: /Trạm sạc xe điện/ }));
    const box = await screen.findByRole("textbox", { name: "Câu hỏi" });
    await waitFor(() => expect(box).toBeEnabled());

    await userEvent.type(box, "Đề yêu cầu gì?{Enter}");
    expect(create).toHaveBeenCalledWith(f8.id);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toHaveValue("Đề yêu cầu gì?");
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

describe("ChatPage notifications", () => {
  it("has the bell in the header at every width", async () => {
    vi.spyOn(assignments, "fetchOpenAssignments").mockResolvedValue([f8]);
    renderPage();
    const header = within(screen.getByRole("main")).getByRole("heading", { level: 2 }).parentElement!;
    expectVisibleBell(within(header).getByRole("button", { name: "Thông báo" }));
  });
});

describe("ChatPage with a self-check question", () => {
  it("fills the question and the assignment once, without sending", async () => {
    vi.spyOn(assignments, "fetchOpenAssignments").mockResolvedValue([f8]);
    const create = vi.spyOn(chat, "createChatSession");
    useChatDraftStore.getState().setDraft({ assignmentId: f8.id, question: "Vì sao sai?" });
    const { unmount } = renderPage();
    const box = await screen.findByRole("textbox", { name: "Câu hỏi" });
    expect(box).toHaveValue("Vì sao sai?");
    await waitFor(() => expect(box).toBeEnabled());
    expect(screen.getByRole("combobox", { name: "Bài tập lớn" })).toHaveTextContent(f8.title);
    expect(useChatDraftStore.getState().draft).toBeNull();
    expect(create).not.toHaveBeenCalled();
    unmount();

    renderPage();
    expect(await screen.findByRole("textbox", { name: "Câu hỏi" })).toHaveValue("");
  });
});

describe("ChatPage on a small screen", () => {
  it("scrolls to the consent button, however long the text above it is", async () => {
    vi.mocked(axiosClient.get).mockResolvedValue({ data: { consentedAt: null, version: 1 } });
    vi.spyOn(assignments, "fetchOpenAssignments").mockResolvedValue([f8]);
    renderPage();
    const accept = await screen.findByRole("button", { name: "Tôi đồng ý" });
    expect(accept.closest(".overflow-y-auto")).toHaveClass("min-h-0");
  });
});
