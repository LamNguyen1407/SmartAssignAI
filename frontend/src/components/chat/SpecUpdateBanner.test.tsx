import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotificationView } from "@/interface/lecturerLoop.interface";
import * as notifications from "@/services/notification.service";
import { SpecUpdateBanner } from "./SpecUpdateBanner";

function update(id: string, assignmentId: string, version: number, changeSummary: string | null) {
  return {
    id,
    kind: "spec_updated",
    assignmentId,
    createdAt: "2026-12-11T07:00:00.000Z",
    readAt: null,
    payload: { documentId: `d${version}`, version, changeSummary },
  } satisfies NotificationView;
}

afterEach(() => vi.restoreAllMocks());

function renderBanner(assignmentId: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <SpecUpdateBanner assignmentId={assignmentId} />
    </QueryClientProvider>,
  );
}

describe("SpecUpdateBanner", () => {
  it("shows the newest unread update of this assignment with its summary", async () => {
    const list = vi
      .spyOn(notifications, "fetchNotifications")
      .mockResolvedValue([
        update("n9", "other", 7, null),
        update("n3", "a1", 3, "- **Mục 3.2** đổi"),
        update("n2", "a1", 2, null),
      ]);
    renderBanner("a1");
    expect(await screen.findByText("Đề đã cập nhật lên phiên bản 3")).toBeInTheDocument();
    expect(screen.getByText("Mục 3.2").tagName).toBe("STRONG");
    expect(screen.queryByText(/phiên bản [27]/)).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(true);
  });

  it("a long word wraps in the update banner", async () => {
    const word = "a".repeat(300);
    vi.spyOn(notifications, "fetchNotifications").mockResolvedValue([update("n3", "a1", 3, word)]);
    renderBanner("a1");
    const box = (await screen.findByText(word)).closest(".overflow-y-auto");
    expect(box).toHaveClass("min-w-0", "break-words");
    // A code line does not wrap: without a limit it would widen the column, and nothing scrolls.
    expect(screen.getByRole("status")).toHaveClass("grid-cols-[0_minmax(0,1fr)]");
    expect(screen.getByRole("status")).not.toHaveClass("grid-cols-[0_1fr]");
  });

  it("is absent for another assignment", async () => {
    const list = vi
      .spyOn(notifications, "fetchNotifications")
      .mockResolvedValue([update("n9", "other", 7, null)]);
    renderBanner("a1");
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByText(/Đề đã cập nhật/)).not.toBeInTheDocument();
  });

  it("shows only the title without a summary, and goes away after Đã xem", async () => {
    const list = vi
      .spyOn(notifications, "fetchNotifications")
      .mockResolvedValueOnce([update("n2", "a1", 2, null)])
      .mockResolvedValue([]);
    const read = vi.spyOn(notifications, "markNotificationRead").mockResolvedValue();
    renderBanner("a1");
    expect(await screen.findByRole("status")).toHaveTextContent(
      /^Đề đã cập nhật lên phiên bản 2Đã xem$/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Đã xem" }));
    expect(read).toHaveBeenCalledWith("n2");
    await waitFor(() => expect(screen.queryByText(/Đề đã cập nhật/)).not.toBeInTheDocument());
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("explains why marking it as seen failed", async () => {
    vi.spyOn(notifications, "fetchNotifications").mockResolvedValue([update("n2", "a1", 2, null)]);
    vi.spyOn(notifications, "markNotificationRead").mockRejectedValue(new Error("SECRET"));
    renderBanner("a1");
    await userEvent.click(await screen.findByRole("button", { name: "Đã xem" }));
    expect(await screen.findByText("Đã có lỗi xảy ra, vui lòng thử lại")).toBeInTheDocument();
  });
});
