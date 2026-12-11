import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatSession } from "@/interface/chat.interface";
import * as chat from "@/services/chat.service";
import ChatSidebar from "./ChatSidebar";

vi.mock("next/navigation", () => ({
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => vi.restoreAllMocks());

const base = {
  courseId: { _id: "c1", name: "Môn A" },
  userId: "u1",
  createdAt: "2026-12-11T00:00:00Z",
  updatedAt: "2026-12-11T00:00:00Z",
};

function renderWith(sessions: ChatSession[]) {
  vi.spyOn(chat, "fetchChatSession").mockResolvedValue({ data: sessions });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatSidebar />
    </QueryClientProvider>,
  );
}

describe("ChatSidebar", () => {
  it("labels a session without assignmentId as Chỉ xem", async () => {
    renderWith([{ ...base, _id: "s1", title: "Phiên cũ" }]);
    expect(await screen.findByText("Chỉ xem")).toBeInTheDocument();
  });

  it("shows the assignment title for a session with an assignment", async () => {
    renderWith([
      { ...base, _id: "s2", title: "Hỏi về đề", assignmentId: { _id: "a1", title: "Trạm sạc xe điện", status: "open" } },
    ]);
    expect(await screen.findByText("Trạm sạc xe điện")).toBeInTheDocument();
    expect(screen.queryByText("Chỉ xem")).not.toBeInTheDocument();
  });
});
