import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { ChatSession } from "@/interface/chat.interface";
import { ChatPanel } from "./ChatPanel";

afterEach(() => vi.restoreAllMocks());

function session(assignment?: { status: string }): ChatSession {
  return {
    _id: "s1",
    courseId: { _id: "c1", name: "Môn A" },
    userId: "u1",
    title: "t",
    createdAt: "",
    updatedAt: "",
    assignmentId: assignment ? { _id: "a1", title: "BTL 1", status: assignment.status } : undefined,
  };
}

it("keeps the typed question when a refresh of the consent fails", async () => {
  const get = vi
    .spyOn(axiosClient, "get")
    .mockResolvedValue({ data: { consentedAt: "2026-12-11T00:00:00Z", version: 1 } } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatPanel
        session={session({ status: "open" })}
        extraDisabledReason={null}
        streaming={false}
        saving={false}
        onSend={() => true}
        onStop={() => {}}
      />
    </QueryClientProvider>,
  );
  await userEvent.type(await screen.findByRole("textbox"), "Câu đang gõ");
  get.mockRejectedValue(new Error("down"));
  await act(async () => {
    await client.invalidateQueries();
    await new Promise((done) => setTimeout(done));
  });
  expect(screen.getByRole("textbox")).toHaveValue("Câu đang gõ");
});

function setup(s: ChatSession | null, consent: "error" | "none" | "given", saving = false) {
  const get = vi.spyOn(axiosClient, "get");
  if (consent === "error") get.mockRejectedValue(new Error("down"));
  else
    get.mockResolvedValue({
      data: { consentedAt: consent === "none" ? null : "2026-12-11T00:00:00Z", version: 1 },
    } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatPanel
        session={s}
        extraDisabledReason={null}
        streaming={false}
        saving={saving}
        onSend={() => true}
        onStop={() => {}}
      />
    </QueryClientProvider>,
  );
  return get;
}

describe("ChatPanel", () => {
  it("shows an Alert with Thử lại and no textbox when the consent query fails", async () => {
    const get = setup(session({ status: "open" }), "error");
    expect(await screen.findByRole("button", { name: "Thử lại" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("shows the consent card and no textbox when not yet consented", async () => {
    setup(session({ status: "open" }), "none");
    expect(await screen.findByRole("button", { name: "Tôi đồng ý" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows the read-only alert for a legacy session", async () => {
    setup(session(), "given");
    expect(await screen.findByText(/Phiên cũ — chỉ xem/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tạo phiên mới" })).toHaveAttribute("href", "/chat");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("disables the textbox for an archived assignment", async () => {
    setup(session({ status: "archived" }), "given");
    expect(await screen.findByText(/đã đóng/)).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it("enables the textbox for an open assignment", async () => {
    setup(session({ status: "open" }), "given");
    expect(await screen.findByRole("textbox")).toBeEnabled();
  });

  it("passes saving to the composer: textbox enabled, Gửi blocked", async () => {
    setup(session({ status: "open" }), "given", true);
    await userEvent.type(await screen.findByRole("textbox"), "hỏi tiếp");
    expect(screen.getByRole("button", { name: "Gửi" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Đang lưu cuộc hội thoại…");
  });
});
