import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import * as assignments from "@/services/assignment.service";
import ChatPage from "./page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/chat/ChatSidebar", () => ({ default: () => null }));

beforeEach(() => {
  // ChatPanel reads the LLM consent.
  vi.spyOn(axiosClient, "get").mockResolvedValue({
    data: { consentedAt: "2026-12-11T00:00:00Z", version: 1 },
  } as never);
});
afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatPage />
    </QueryClientProvider>,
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
