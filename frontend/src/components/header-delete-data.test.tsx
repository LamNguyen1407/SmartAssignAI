import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider, Modal } from "antd";
import { AxiosError } from "axios";
import type { ReactNode } from "react";
import { toast } from "react-toastify";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { API_ERROR_MESSAGES, ApiError } from "@/lib/api-error";
import { noteDeletion, readDeletion } from "@/lib/account-deletion";
import * as chat from "@/services/chat.service";
import * as meData from "@/services/me-data.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { useChatDraftStore } from "@/stores/useChatDraftStore";
import { useChatStreamStore } from "@/stores/useChatStreamStore";
import LoginForm from "./auth/LoginForm";
import ChatSidebar from "./chat/ChatSidebar";
import Header from "./Header";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useParams: () => ({}) }));

const ITEM = "Xoá tài khoản và dữ liệu của tôi";
const deleteMyData = vi.spyOn(meData, "deleteMyData");
const toasts = {
  success: vi.spyOn(toast, "success"),
  error: vi.spyOn(toast, "error"),
};
const deleted = {
  chatSessions: 1,
  messages: 4,
  escalations: 0,
  notifications: 0,
  quotas: 1,
  tokens: 1,
  submissions: 2,
  assessments: 1,
  files: 2,
  account: 1,
};

// jsdom fires no animationend, so an animated modal would never close.
beforeAll(() => ConfigProvider.config({ theme: { token: { motion: false } } }));
const initial = useAuthStore.getState();
beforeEach(() => {
  useAuthStore.setState({ user: "u1", name: "Nguyễn Văn Mẫu", role: "user" });
  deleteMyData.mockResolvedValue({ deleted, gradingJobs: "erased" });
  Object.values(toasts).forEach((spy) => spy.mockReturnValue("t"));
});
afterEach(async () => {
  sessionStorage.clear();
  vi.clearAllMocks();
  push.mockReset();
  // The dialog lives outside the rendered tree.
  act(() => Modal.destroyAll());
  await waitFor(() => expect(document.querySelector(".ant-modal-confirm")).toBeNull());
  act(() => useAuthStore.setState(initial, true));
});

const Wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

function renderHeader() {
  const client = new QueryClient();
  client.setQueryData(["chat", "sessions"], ["phiên của tôi"]);
  render(
    <QueryClientProvider client={client}>
      <Header />
    </QueryClientProvider>,
  );
  return client;
}

async function openMenu() {
  await userEvent.hover(screen.getByText("Nguyễn Văn Mẫu"));
  return screen.findByRole("menu");
}
async function openDialog() {
  await openMenu();
  // A menu opened again stays in its opening animation in jsdom, which blocks the pointer.
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(await screen.findByRole("menuitem", { name: new RegExp(ITEM) }));
  return screen.findByRole("dialog");
}
const confirm = (dialog: HTMLElement) =>
  userEvent.click(within(dialog).getByRole("button", { name: "Xoá tài khoản" }));

describe("deleting my data", () => {
  it.each(["lecture", "admin"])("is not offered to the role %s", async (role) => {
    useAuthStore.setState({ role });
    renderHeader();
    const menu = await openMenu();
    expect(within(menu).getByText("Đăng xuất")).toBeInTheDocument();
    expect(within(menu).queryByText(ITEM)).not.toBeInTheDocument();
  });

  it("dialog names what is kept", async () => {
    renderHeader();
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent("Xoá tài khoản và dữ liệu của bạn?");
    expect(dialog).toHaveTextContent("Không khôi phục được");
    const lists = within(dialog).getAllByRole("list");
    const kept = within(lists[1]).getAllByRole("listitem").map((li) => li.textContent);
    expect(kept).toHaveLength(6);
    [/giảng viên tải lên/, /FAQ/, /Nháp gợi ý/, /Langfuse.*Đúng\/Sai/, /sao lưu/, /nhà cung cấp LLM/].forEach(
      (text, i) => expect(kept[i]).toMatch(text),
    );
    expect(dialog).toHaveTextContent("Hiện chưa có thời hạn lưu cho phần còn giữ");
    expect(dialog.textContent?.toLowerCase()).not.toContain("toàn bộ");
    expect(deleteMyData).not.toHaveBeenCalled();
  });

  it("does nothing when cancelled, and does not put the focus on the delete button", async () => {
    const client = renderHeader();
    const dialog = await openDialog();
    const cancel = within(dialog).getByRole("button", { name: "Huỷ" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.click(cancel);
    expect(deleteMyData).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(client.getQueryCache().getAll()).toHaveLength(1);
  });

  // The login page takes the place of the page, as the router does it. A page that still reads
  // data while the account is wiped would be sent to /login by a reload, and the news be lost.
  function renderChat() {
    const list = vi.spyOn(chat, "fetchChatSession").mockResolvedValue({ data: [] } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = (ui: ReactNode) => <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
    const view = render(
      page(
        <>
          <Header />
          <ChatSidebar />
        </>,
      ),
    );
    // Not at once: the router loads the page first.
    push.mockImplementation(() =>
      setTimeout(() => view.rerender(page(<LoginForm />)), 50),
    );
    return { client, list };
  }
  async function openChatDialog() {
    await userEvent.hover(screen.getAllByText("Nguyễn Văn Mẫu")[0]);
    await userEvent.click(await screen.findByRole("menuitem", { name: new RegExp(ITEM) }));
    return screen.findByRole("dialog");
  }

  it.each([
    ["erased", "Đã xoá tài khoản."],
    [
      "pending",
      "Đã xoá tài khoản. Kết quả chấm còn lại sẽ được hệ thống tự xoá sau.",
    ],
  ] as const)("tells the result on the login page: %s", async (gradingJobs, text) => {
    deleteMyData.mockResolvedValue({ deleted, gradingJobs });
    const { list } = renderChat();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    await confirm(await openChatDialog());
    expect(await screen.findByRole("status")).toHaveTextContent(text);
    // The form is below the fold on a phone: the focus scrolls there.
    expect(screen.getByRole("status")).toHaveFocus();
    expect(push).toHaveBeenCalledExactlyOnceWith("/login");
    expect(deleteMyData).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
    expect(text).not.toMatch(/phút/);
  });

  it("still tells it after a reload of the login page, and not once it was left", async () => {
    noteDeletion("erased");
    const { unmount } = render(<LoginForm />, { wrapper: Wrapper });
    expect(screen.getByRole("status")).toHaveTextContent("Đã xoá tài khoản.");
    expect(readDeletion()).toBe("erased"); // a reload does not run the clean-up
    unmount();
    render(<LoginForm />, { wrapper: Wrapper });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("leaves nothing of the account in the stores", async () => {
    const { client } = renderChat();
    const aborted = vi.fn();
    vi.spyOn(chat, "streamMessage").mockImplementation((_, __, { signal }) => {
      signal.addEventListener("abort", aborted);
      return new Promise(() => {});
    });
    act(() => {
      useChatStreamStore.getState().ask("s1", "Câu hỏi của tôi", () => {});
      useChatDraftStore.getState().setDraft({ assignmentId: "a1", question: "Câu nháp" });
    });
    await confirm(await openChatDialog());
    await screen.findByRole("status");
    expect(useAuthStore.getState()).toMatchObject({ user: null, role: "", name: "" });
    expect(useChatStreamStore.getState()).toMatchObject({ streams: {}, inFlight: {} });
    expect(useChatDraftStore.getState().draft).toBeNull();
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(client.getQueryCache().getAll()).toEqual([]);
  });

  it("shows that the deletion is running, and cannot be called off", async () => {
    deleteMyData.mockReturnValue(new Promise(() => {}));
    renderHeader();
    const dialog = await openDialog();
    await confirm(dialog);
    expect(within(dialog).getByRole("button", { name: /Xoá tài khoản/ })).toHaveClass(
      "ant-btn-loading",
    );
    expect(within(dialog).getByRole("button", { name: "Huỷ" })).toBeDisabled();
  });

  it.each([
    ["the server fails midway", new ApiError(500)],
    ["the answer is lost", new AxiosError("SECRET", "ERR_NETWORK")],
  ])("says that a part may be gone and that trying again finishes it: %s", async (_, error) => {
    deleteMyData.mockRejectedValueOnce(error);
    const client = renderHeader();
    await confirm(await openDialog());
    const notice = await screen.findByText(/Một phần dữ liệu có thể đã bị xoá/);
    expect(notice).toHaveTextContent(/lần nữa để xoá nốt/);
    expect(push).not.toHaveBeenCalled();
    expect(client.getQueryState(["chat", "sessions"])?.isInvalidated).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Đã hiểu" }));

    // The first request did finish on the server: there is no account left to delete.
    deleteMyData.mockRejectedValueOnce(new ApiError(401, "account_gone"));
    await confirm(await openDialog());
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith("/login"));
    expect(readDeletion()).toBe("erased");
    expect(toasts.error).not.toHaveBeenCalled();
  });

  // Only the server knows whether the account is gone; an earlier attempt proves nothing.
  it.each([
    ["the first attempt", []],
    ["an attempt after a lost one", [new AxiosError("SECRET", "ERR_NETWORK")]],
    ["an attempt after a server error", [new ApiError(500)]],
  ])("neither claims nor denies the deletion when the session has ended: %s", async (_, before) => {
    renderHeader();
    for (const error of before) {
      deleteMyData.mockRejectedValueOnce(error);
      await confirm(await openDialog());
      await userEvent.click(await screen.findByRole("button", { name: "Đã hiểu" }));
    }
    deleteMyData.mockRejectedValueOnce(new ApiError(401));
    await confirm(await openDialog());
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith("/login?ended"));
    render(<LoginForm />, { wrapper: Wrapper });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/Chưa xác nhận được việc xoá tài khoản\. Hãy đăng nhập lại/);
    expect(status).not.toHaveTextContent(/Đã xoá tài khoản|chưa được thực hiện/);
  });

  it("stays and explains when the server refuses", async () => {
    deleteMyData.mockRejectedValue(new ApiError(403, "role_not_supported"));
    const client = renderHeader();
    await confirm(await openDialog());
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledExactlyOnceWith(API_ERROR_MESSAGES.role_not_supported),
    );
    expect(push).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).toBe("u1");
    expect(client.getQueryCache().getAll()).toHaveLength(1);
  });
});
