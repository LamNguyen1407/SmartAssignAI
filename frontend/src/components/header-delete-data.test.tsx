import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider, Modal } from "antd";
import { toast } from "react-toastify";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { API_ERROR_MESSAGES, ApiError } from "@/lib/api-error";
import * as meData from "@/services/me-data.service";
import { useAuthStore } from "@/stores/useAuthStore";
import Header from "./Header";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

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
  vi.clearAllMocks();
  push.mockReset();
  // The dialog lives outside the rendered tree.
  act(() => Modal.destroyAll());
  await waitFor(() => expect(document.querySelector(".ant-modal-confirm")).toBeNull());
  act(() => useAuthStore.setState(initial, true));
});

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
  await userEvent.click(await screen.findByRole("menuitem", { name: new RegExp(ITEM) }));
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
    [/giảng viên tải lên/, /FAQ/, /Nháp gợi ý/, /Langfuse/, /sao lưu/, /nhà cung cấp LLM/].forEach(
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

  it("delete data logs out and redirects", async () => {
    const client = renderHeader();
    let leftAtLogin: unknown;
    push.mockImplementation(() => {
      leftAtLogin = [client.getQueryCache().getAll().length, useAuthStore.getState().user];
    });
    await confirm(await openDialog());
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith("/login"));
    expect(leftAtLogin).toEqual([0, null]);
    expect(deleteMyData).toHaveBeenCalledTimes(1);
    expect(toasts.success).toHaveBeenCalledExactlyOnceWith("Đã xoá tài khoản.");
  });

  it("pending grading jobs are mentioned", async () => {
    deleteMyData.mockResolvedValue({ deleted, gradingJobs: "pending" });
    renderHeader();
    await confirm(await openDialog());
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
    expect(toasts.success).toHaveBeenCalledExactlyOnceWith(
      "Đã xoá tài khoản. Kết quả chấm còn lại sẽ được xoá trong ít phút.",
    );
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
