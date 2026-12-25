import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as chat from "@/services/chat.service";
import { ChatHistoryDrawer } from "./ChatHistoryDrawer";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "s1" }),
  useRouter: () => ({ push: vi.fn() }),
}));

// jsdom has no matchMedia. `widen` tells the page that the window has grown past 1024 px.
let widen: () => void;
beforeEach(() => {
  const wide = new EventTarget();
  widen = () => void wide.dispatchEvent(Object.assign(new Event("change"), { matches: true }));
  vi.stubGlobal("matchMedia", () => wide);
  vi.spyOn(chat, "fetchChatSession").mockResolvedValue({
    data: [
      {
        _id: "s2",
        title: "Hỏi về đề",
        courseId: { _id: "c1", name: "Môn A" },
        userId: "u1",
        createdAt: "2026-12-11T00:00:00Z",
        updatedAt: "2026-12-11T00:00:00Z",
      },
    ],
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openDrawer() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatHistoryDrawer />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Các cuộc hội thoại" }));
  return screen.findByRole("dialog");
}
const isOpen = () => document.querySelector(".ant-drawer-open") !== null;

describe("ChatHistoryDrawer", () => {
  it("lists the conversations and closes when one is chosen", async () => {
    const drawer = await openDrawer();
    const link = await within(drawer).findByRole("link", { name: /Hỏi về đề/ });
    expect(link).toHaveAttribute("href", "/chat/s2");
    // jsdom cannot navigate.
    link.addEventListener("click", (e) => e.preventDefault());
    await userEvent.click(link);
    await waitFor(() => expect(isOpen()).toBe(false));
  });

  it("closes when the window becomes wide enough for the sidebar", async () => {
    await openDrawer();
    act(() => widen());
    await waitFor(() => expect(isOpen()).toBe(false));
  });

  it("stays open while a conversation is being deleted", async () => {
    const drawer = await openDrawer();
    await userEvent.click(await within(drawer).findByRole("button", { name: "Xoá Hỏi về đề" }));
    expect(await screen.findByText("Xoá cuộc hội thoại?")).toBeInTheDocument();
    expect(isOpen()).toBe(true);
  });
});
