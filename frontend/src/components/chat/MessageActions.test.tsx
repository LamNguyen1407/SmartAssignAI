import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageDto } from "@/interface/chat.interface";
import type { EscalationStudentView } from "@/interface/lecturerLoop.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import { chatKeys } from "@/services/chat.keys";
import * as messages from "@/services/message.service";
import { MessageActions } from "./MessageActions";

const message: ChatMessageDto = {
  _id: "m1",
  type: "assistant",
  content: "trả lời",
  createdAt: "2026-12-11T00:00:00.000Z",
  status: "not_in_spec",
  citations: [],
};

const escalation: EscalationStudentView = {
  id: "e1",
  messageId: "m1",
  reason: "not_in_spec",
  status: "open",
  createdAt: "2026-12-11T00:00:00.000Z",
  resolvedAt: null,
};

const NOTICES = [
  "Câu hỏi này và câu trả lời của bot sẽ được gửi cho giảng viên, không kèm tên bạn.",
  "Giảng viên có thể dùng câu hỏi, có hoặc không chỉnh sửa, làm mục FAQ cho cả lớp, không kèm tên bạn.",
  "Câu đã gửi vẫn được giữ lại sau khi bạn xoá cuộc hội thoại.",
  "Nếu câu hỏi có tên, mã số sinh viên, email hay số điện thoại, đừng gửi: hãy đặt lại câu hỏi không có thông tin đó.",
];

beforeEach(() => {
  vi.spyOn(messages, "fetchSessionEscalations").mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

function renderActions(over: Partial<ChatMessageDto> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const shown = { ...message, ...over };
  client.setQueryData(chatKeys.messages("s1"), [shown]);
  const view = render(
    <QueryClientProvider client={client}>
      <MessageActions message={shown} sessionId="s1" />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

async function openDialog() {
  await userEvent.click(screen.getByRole("button", { name: "Hỏi giảng viên" }));
  return screen.findByRole("alertdialog");
}

describe("MessageActions", () => {
  it("shows nothing for a message without a status or from the user", () => {
    const { container, unmount } = renderActions({ status: undefined });
    expect(container).toBeEmptyDOMElement();
    unmount();
    expect(renderActions({ type: "user" }).container).toBeEmptyDOMElement();
    expect(messages.fetchSessionEscalations).not.toHaveBeenCalled();
  });
});

describe("Hỏi giảng viên (E1)", () => {
  // The app header is sticky at z-[1000]; on a short screen it would hide the title and a notice.
  it("opens the dialog above the app header", async () => {
    renderActions();
    const dialog = await openDialog();
    expect(dialog).toHaveClass("z-[1001]");
    expect(dialog).not.toHaveClass("z-50");
  });

  it.each(["not_in_spec", "low_confidence"] as const)("stands out for a %s answer", (status) => {
    renderActions({ status });
    expect(screen.getByRole("button", { name: "Hỏi giảng viên" })).toHaveClass("bg-primary");
  });

  it("is a ghost button for an answered message", () => {
    renderActions({ status: "answered" });
    const button = screen.getByRole("button", { name: "Hỏi giảng viên" });
    expect(button).toHaveClass("hover:bg-accent");
    expect(button).not.toHaveClass("bg-primary");
  });

  it("says what is forwarded before the student confirms, and Huỷ sends nothing", async () => {
    const send = vi.spyOn(messages, "escalateMessage");
    renderActions();
    const dialog = await openDialog();
    for (const notice of NOTICES) expect(within(dialog).getByText(notice)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Huỷ" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(send).not.toHaveBeenCalled();
  });

  it("sends once for two quick confirmations, then says it was sent", async () => {
    let finish: (v: EscalationStudentView) => void = () => {};
    const send = vi.spyOn(messages, "escalateMessage").mockImplementation(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    renderActions();
    const dialog = await openDialog();
    const confirm = within(dialog).getByRole("button", { name: "Gửi cho giảng viên" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith("m1");
    finish(escalation);
    expect(await screen.findByRole("button", { name: "Đã gửi cho giảng viên" })).toBeDisabled();
    expect(send).toHaveBeenCalledTimes(1);
    // The session list is read again so the other views of the message agree.
    await waitFor(() => expect(messages.fetchSessionEscalations).toHaveBeenCalledTimes(2));
  });

  it("cannot be closed while the question is being sent", async () => {
    let fail: (err: Error) => void = () => {};
    vi.spyOn(messages, "escalateMessage").mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    renderActions();
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Gửi cho giảng viên" }));
    const cancel = within(dialog).getByRole("button", { name: "Huỷ" });
    await waitFor(() => expect(cancel).toBeDisabled());
    await userEvent.keyboard("{Escape}");
    fail(new AxiosError("SECRET", "ERR_NETWORK"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      API_ERROR_MESSAGES.network_error,
    );
    expect(cancel).toBeEnabled();
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("says so at once when the browser is offline, and can be closed", async () => {
    vi.spyOn(messages, "escalateMessage").mockRejectedValue(
      new AxiosError("SECRET", "ERR_NETWORK"),
    );
    onlineManager.setOnline(false);
    try {
      renderActions();
      const dialog = await openDialog();
      await userEvent.click(within(dialog).getByRole("button", { name: "Gửi cho giảng viên" }));
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        API_ERROR_MESSAGES.network_error,
      );
      await userEvent.click(within(dialog).getByRole("button", { name: "Huỷ" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("keeps the dialog open with the reason when sending fails, and allows another try", async () => {
    const send = vi
      .spyOn(messages, "escalateMessage")
      .mockRejectedValueOnce(new AxiosError("SECRET", "ERR_NETWORK"))
      .mockResolvedValueOnce(escalation);
    renderActions();
    const dialog = await openDialog();
    const confirm = within(dialog).getByRole("button", { name: "Gửi cho giảng viên" });
    await userEvent.click(confirm);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      API_ERROR_MESSAGES.network_error,
    );
    await userEvent.click(confirm);
    expect(await screen.findByRole("button", { name: "Đã gửi cho giảng viên" })).toBeDisabled();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["open", "Đã gửi cho giảng viên"],
    ["answered", "Giảng viên đã trả lời"],
    ["closed", "Giảng viên đã xem"],
  ] as const)("names an existing escalation that is %s", async (status, label) => {
    vi.mocked(messages.fetchSessionEscalations).mockResolvedValue([
      { ...escalation, id: "e0", messageId: "other", status: "open" },
      { ...escalation, status },
    ]);
    renderActions();
    expect(await screen.findByRole("button", { name: label })).toBeDisabled();
    expect(messages.fetchSessionEscalations).toHaveBeenCalledWith("s1");
  });
});

describe("Đúng / Sai (E2)", () => {
  const updatedAt = "2026-12-11T00:00:00.000Z";

  it("marks the current rating as pressed", () => {
    renderActions({ feedback: { rating: "correct", reason: null, updatedAt } });
    expect(screen.getByRole("button", { name: "Đúng" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Sai" })).toHaveAttribute("aria-pressed", "false");
  });

  it("sends Đúng at once and stores the answer in the message cache", async () => {
    const feedback = { rating: "correct" as const, reason: null, updatedAt };
    const send = vi.spyOn(messages, "sendFeedback").mockResolvedValue({ messageId: "m1", feedback });
    const { client } = renderActions();
    await userEvent.click(screen.getByRole("button", { name: "Đúng" }));
    expect(send).toHaveBeenCalledWith("m1", { rating: "correct" });
    await waitFor(() =>
      expect(client.getQueryData<ChatMessageDto[]>(chatKeys.messages("s1"))?.[0].feedback).toEqual(
        feedback,
      ),
    );
  });

  it("asks for an optional reason after Sai and sends it trimmed", async () => {
    const send = vi.spyOn(messages, "sendFeedback").mockResolvedValue({
      messageId: "m1",
      feedback: { rating: "wrong", reason: "sai số tiền", updatedAt },
    });
    renderActions();
    await userEvent.click(screen.getByRole("button", { name: "Sai" }));
    expect(send).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole("textbox", { name: /Lý do/ }), "  sai số tiền ");
    await userEvent.click(screen.getByRole("button", { name: "Gửi" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("m1", { rating: "wrong", reason: "sai số tiền" }),
    );
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
  });

  it("sends Sai without a reason when the box is empty", async () => {
    const send = vi.spyOn(messages, "sendFeedback").mockResolvedValue({
      messageId: "m1",
      feedback: { rating: "wrong", reason: null, updatedAt },
    });
    renderActions();
    await userEvent.click(screen.getByRole("button", { name: "Sai" }));
    await userEvent.click(screen.getByRole("button", { name: "Gửi" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][1]).toStrictEqual({ rating: "wrong" });
  });

  it("refuses a reason of 501 characters without calling the service", async () => {
    const send = vi.spyOn(messages, "sendFeedback");
    renderActions();
    await userEvent.click(screen.getByRole("button", { name: "Sai" }));
    const box = screen.getByRole("textbox", { name: /Lý do/ });
    fireEvent.change(box, { target: { value: "a".repeat(501) } });
    await userEvent.click(screen.getByRole("button", { name: "Gửi" }));
    expect(await screen.findByText("Lý do dài tối đa 500 ký tự.")).toBeInTheDocument();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(send).not.toHaveBeenCalled();
  });

  it("counts the reason in characters as the server does, not in UTF-16 units", async () => {
    const reason = "𝑛".repeat(500);
    const send = vi.spyOn(messages, "sendFeedback").mockResolvedValue({
      messageId: "m1",
      feedback: { rating: "wrong", reason, updatedAt },
    });
    renderActions();
    await userEvent.click(screen.getByRole("button", { name: "Sai" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Lý do/ }), { target: { value: reason } });
    await userEvent.click(screen.getByRole("button", { name: "Gửi" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("m1", { rating: "wrong", reason }));
  });

  it("explains a failed request with the shared sentence", async () => {
    vi.spyOn(messages, "sendFeedback").mockRejectedValue(new AxiosError("SECRET", "ERR_NETWORK"));
    renderActions();
    await userEvent.click(screen.getByRole("button", { name: "Đúng" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(API_ERROR_MESSAGES.network_error);
  });
});
