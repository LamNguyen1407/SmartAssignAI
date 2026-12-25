import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationView } from "@/interface/lecturerLoop.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import * as notifications from "@/services/notification.service";
import { NotificationBell } from "./NotificationBell";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const answered: NotificationView = {
  id: "n1",
  kind: "escalation_resolved",
  assignmentId: "a1",
  createdAt: "2026-12-11T08:00:00.000Z",
  readAt: null,
  payload: {
    escalationId: "e1",
    messageId: "m1",
    sessionId: "s1",
    status: "answered",
    faq: {
      id: "f1",
      question: "Có được phúc khảo không?",
      answer: "<script>alert(1)</script>**Có**",
    },
    note: null,
  },
};
const updated: NotificationView = {
  id: "n2",
  kind: "spec_updated",
  assignmentId: "a1",
  createdAt: "2026-12-11T07:00:00.000Z",
  readAt: null,
  payload: { documentId: "d2", version: 2, changeSummary: "- Mục 3.2 đổi kết quả" },
};

function serve(all: NotificationView[]) {
  return vi
    .spyOn(notifications, "fetchNotifications")
    .mockImplementation(async (unread) => (unread ? all.filter((n) => n.readAt === null) : all));
}

beforeEach(() => push.mockReset());
afterEach(() => vi.restoreAllMocks());

function renderBell() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NotificationBell />
    </QueryClientProvider>,
  );
}

async function openList(name: string) {
  await userEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog");
}

describe("NotificationBell", () => {
  it("names the number of unread notifications", async () => {
    serve([answered, updated]);
    renderBell();
    const bell = await screen.findByRole("button", { name: "2 thông báo chưa đọc" });
    expect(bell).toHaveTextContent("2");
  });

  it("shows no number when everything is read, and says when the list is empty", async () => {
    serve([]);
    renderBell();
    const dialog = await openList("Thông báo");
    expect(await within(dialog).findByText("Bạn chưa có thông báo nào.")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("marks an answered question as read, then opens its conversation", async () => {
    serve([answered, updated]);
    const order: string[] = [];
    vi.spyOn(notifications, "markNotificationRead").mockImplementation(async (id) => {
      order.push(`read ${id}`);
    });
    push.mockImplementation((url: string) => order.push(`push ${url}`));
    renderBell();
    const dialog = await openList("2 thông báo chưa đọc");
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: "Giảng viên đã trả lời câu hỏi bạn chuyển",
      }),
    );
    await waitFor(() => expect(order).toEqual(["read n1", "push /chat/s1"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  // The app header is sticky at z-[1000]; below it the title and the close button are hidden.
  it("opens the list above the app header", async () => {
    serve([]);
    renderBell();
    const dialog = await openList("Thông báo");
    expect(dialog).toHaveClass("z-[1001]");
    expect(dialog).not.toHaveClass("z-50");
  });

  it("opens the conversation without waiting for the lists to load again", async () => {
    const fetch = serve([answered]);
    vi.spyOn(notifications, "markNotificationRead").mockImplementation(async () => {
      fetch.mockImplementation(() => new Promise(() => {}));
    });
    renderBell();
    const dialog = await openList("1 thông báo chưa đọc");
    await userEvent.click(await within(dialog).findByRole("button", { name: /Giảng viên đã trả lời/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/chat/s1"));
  });

  it("opens the conversation when marking fails, and the notification stays unread", async () => {
    serve([answered]);
    vi.spyOn(notifications, "markNotificationRead").mockRejectedValue(
      new AxiosError("SECRET", "ERR_NETWORK"),
    );
    renderBell();
    const dialog = await openList("1 thông báo chưa đọc");
    await userEvent.click(await within(dialog).findByRole("button", { name: /Giảng viên đã trả lời/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/chat/s1"));
    expect(await screen.findByRole("button", { name: "1 thông báo chưa đọc" })).toBeInTheDocument();
  });

  it("opens the conversation of a read notification without marking it again", async () => {
    serve([{ ...answered, readAt: "2026-12-11T09:00:00.000Z" }]);
    const read = vi.spyOn(notifications, "markNotificationRead");
    renderBell();
    const dialog = await openList("Thông báo");
    await userEvent.click(await within(dialog).findByRole("button", { name: /Giảng viên đã trả lời/ }));
    expect(push).toHaveBeenCalledWith("/chat/s1");
    expect(read).not.toHaveBeenCalled();
  });

  it("renders the lecturer's answer as sanitized Markdown", async () => {
    serve([answered]);
    renderBell();
    const dialog = await openList("1 thông báo chưa đọc");
    const strong = await within(dialog).findByText("Có");
    expect(strong.tagName).toBe("STRONG");
    expect(document.querySelector("script")).toBeNull();
    expect(within(dialog).getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(within(dialog).getByText("Có được phúc khảo không?")).toBeInTheDocument();
  });

  it("shows the lecturer's note for a question that was closed", async () => {
    serve([
      {
        ...answered,
        payload: { ...answered.payload, status: "closed", faq: null, note: "Đã giải đáp trên lớp" },
      },
    ]);
    renderBell();
    const dialog = await openList("1 thông báo chưa đọc");
    expect(
      await within(dialog).findByRole("button", { name: "Giảng viên đã xem câu hỏi bạn chuyển" }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Đã giải đáp trên lớp")).toBeInTheDocument();
  });

  it("a withdrawn answer is announced as withdrawn", async () => {
    const note = "Giảng viên đã rút câu trả lời này.";
    serve([{ ...answered, payload: { ...answered.payload, faq: null, note } }]);
    renderBell();
    const dialog = await openList("1 thông báo chưa đọc");
    expect(
      await within(dialog).findByRole("button", {
        name: "Câu trả lời cho câu hỏi bạn chuyển đã được rút",
      }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Giảng viên đã trả lời/)).not.toBeInTheDocument();
    expect(within(dialog).getByText(note)).toBeInTheDocument();
  });

  // A list item is a flex box: without these classes one long word makes the sheet scroll sideways.
  it("wraps a long unbroken word in a note and in a change summary", async () => {
    const word = "a".repeat(300);
    serve([
      {
        ...answered,
        payload: { ...answered.payload, status: "closed", faq: null, note: `note${word}` },
      },
      { ...updated, payload: { ...updated.payload, changeSummary: `summary${word}` } },
    ]);
    renderBell();
    const dialog = await openList("2 thông báo chưa đọc");
    for (const text of [`note${word}`, `summary${word}`]) {
      const box = (await within(dialog).findByText(text)).closest(".break-words");
      expect(box).toHaveClass("w-full", "min-w-0");
    }
  });

  it("lets the student mark a spec update as seen", async () => {
    serve([updated]);
    const read = vi.spyOn(notifications, "markNotificationRead").mockResolvedValue();
    renderBell();
    const dialog = await openList("1 thông báo chưa đọc");
    expect(await within(dialog).findByText("Đề đã cập nhật lên phiên bản 2")).toBeInTheDocument();
    expect(within(dialog).getByText("Mục 3.2 đổi kết quả")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Đã xem" }));
    expect(read).toHaveBeenCalledWith("n2");
    expect(push).not.toHaveBeenCalled();
  });

  it("explains a failed list and loads it again on Thử lại", async () => {
    const fetch = vi
      .spyOn(notifications, "fetchNotifications")
      .mockRejectedValue(new AxiosError("SECRET", "ERR_NETWORK"));
    renderBell();
    const dialog = await openList("Thông báo");
    expect(await within(dialog).findByText(API_ERROR_MESSAGES.network_error)).toBeInTheDocument();
    fetch.mockResolvedValue([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Thử lại" }));
    expect(await within(dialog).findByText("Bạn chưa có thông báo nào.")).toBeInTheDocument();
  });
});
