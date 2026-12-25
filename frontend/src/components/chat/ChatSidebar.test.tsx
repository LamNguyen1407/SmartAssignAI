import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatSession } from "@/interface/chat.interface";
import * as chat from "@/services/chat.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { axiosError } from "@/test/axios-error";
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

  it("tells in Vietnamese that a deletion failed", async () => {
    vi.spyOn(chat, "deleteChatSession").mockRejectedValue(axiosError(500, {}));
    const error = vi.spyOn(toast, "error").mockReturnValue("t");
    renderWith([{ ...base, _id: "s1", title: "Hỏi về đề" }]);
    await userEvent.click(await screen.findByRole("button", { name: "Xoá Hỏi về đề" }));
    const dialog = await screen.findByRole("dialog", { name: "Xoá cuộc hội thoại?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Xoá" }));
    await waitFor(() =>
      expect(error).toHaveBeenCalledExactlyOnceWith("Hệ thống đang bận, vui lòng thử lại"),
    );
  });

  it("starts a conversation with one stop of the Tab key", async () => {
    renderWith([]);
    const link = screen.getByRole("link", { name: "Cuộc hội thoại mới" });
    expect(link.querySelector("button")).toBeNull();
  });

  it("shows the date and the role in Vietnamese", async () => {
    useAuthStore.setState({ name: "Sinh Viên Mẫu", role: "user" });
    // 24:00 in Vietnam: the date must not depend on the time zone of the computer.
    renderWith([{ ...base, createdAt: "2026-12-24T17:00:00Z", _id: "s1", title: "Hỏi về đề" }]);
    expect(await screen.findByText("25/12/26")).toBeInTheDocument();
    expect(screen.getByText("Sinh viên")).toBeInTheDocument();
  });
});
