import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ClientAuthWrapper from "@/app/AuthWrapper";
import * as auth from "@/services/auth.service";
import { submissionKeys } from "@/services/submission.keys";
import { useAuthStore } from "@/stores/useAuthStore";
import { axiosError } from "@/test/axios-error";
import LoginForm from "./auth/LoginForm";
import { DashboardLayout } from "./dashboard/dashboard-layout";
import SliderLayout from "./dashboard/DashboardLayout";
import Header from "./Header";

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => "/",
}));
vi.mock("@/services/auth.service");
vi.mock("@/components/loading/Loading", () => ({ default: () => null })); // its CSS needs PostCSS

const DETAIL = submissionKeys.detail("x");
const LIST = submissionKeys.assessmentList("a", {});

beforeEach(() => {
  // jsdom has no matchMedia; antd's Sider and the sidebar ask for it.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  vi.spyOn(toast, "success").mockReturnValue("t");
  vi.spyOn(toast, "error").mockReturnValue("t");
  useAuthStore.setState({ user: "u1", role: "lecture", name: "Giảng Viên Mẫu", loading: false });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

// The cache of the user before, and what was left of it at each change of page.
function renderWithCache(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  client.setQueryData(DETAIL, "của người trước");
  client.setQueryData(LIST, "của người trước");
  const cached = () => [client.getQueryData(DETAIL), client.getQueryData(LIST)];
  const atPush: unknown[][] = [];
  nav.push.mockImplementation(() => atPush.push(cached()));
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return { cached, atPush };
}

const EMPTY = [undefined, undefined];
const KEPT = ["của người trước", "của người trước"];

async function logOutFromMenu(name: string) {
  await userEvent.hover(screen.getByText(name));
  await userEvent.click(await screen.findByText("Đăng xuất"));
}

const LOGOUTS: [string, React.ReactNode, () => Promise<void>][] = [
  ["Header", <Header key="h" />, () => logOutFromMenu("Giảng Viên Mẫu")],
  [
    "the dashboard layout",
    <SliderLayout key="s">nội dung</SliderLayout>,
    () => logOutFromMenu("Giảng Viên Mẫu"),
  ],
  [
    "the home layout",
    <DashboardLayout key="d">nội dung</DashboardLayout>,
    () => userEvent.click(screen.getByRole("button", { name: "Đăng xuất" })),
  ],
];

describe("the query cache when the user changes (D57)", () => {
  it.each(LOGOUTS)("is empty before %s leaves after a logout", async (_, ui, logOut) => {
    vi.mocked(auth.LogoutUser).mockResolvedValue({} as never);
    const { atPush } = renderWithCache(ui);
    await logOut();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/login"));
    expect(atPush).toEqual([EMPTY]);
  });

  it.each(LOGOUTS)("stays when the logout of %s fails", async (_, ui, logOut) => {
    vi.mocked(auth.LogoutUser).mockRejectedValue(new Error("offline"));
    const { cached } = renderWithCache(ui);
    await logOut();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(cached()).toEqual(KEPT);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("is empty before the login form leaves", async () => {
    vi.mocked(auth.LoginUser).mockResolvedValue({ data: { data: { role: "user" } } } as never);
    vi.mocked(auth.checkAuth).mockResolvedValue({ data: { user: {} } } as never);
    const { atPush } = renderWithCache(<LoginForm />);
    await userEvent.type(screen.getByPlaceholderText("Nhập tên hoặc email"), "mau");
    await userEvent.type(screen.getByPlaceholderText("Nhập mật khẩu"), "not-a-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/chat"));
    expect(atPush).toEqual([EMPTY]);
  });
});

describe("the account after a login", () => {
  it("is kept while the login page waits for the next page", async () => {
    const account = { userId: "u2", role: "user", name: "Sinh Viên Mẫu" };
    vi.mocked(auth.checkAuth).mockRejectedValueOnce(axiosError(401, {}));
    vi.mocked(auth.checkAuth).mockResolvedValue({ data: { user: account } } as never);
    vi.mocked(auth.LoginUser).mockResolvedValue({ data: { data: { role: "user" } } } as never);
    useAuthStore.setState({ loading: true });
    render(
      <ClientAuthWrapper>
        <LoginForm />
      </ClientAuthWrapper>,
    );
    await userEvent.type(await screen.findByPlaceholderText("Nhập tên hoặc email"), "mau");
    await userEvent.type(screen.getByPlaceholderText("Nhập mật khẩu"), "not-a-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/chat"));
    await screen.findByPlaceholderText("Nhập tên hoặc email");
    expect(useAuthStore.getState()).toMatchObject({
      user: "u2",
      role: "user",
      name: "Sinh Viên Mẫu",
    });
  });
});
