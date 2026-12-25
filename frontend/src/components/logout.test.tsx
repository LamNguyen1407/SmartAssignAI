import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as auth from "@/services/auth.service";
import { escalationKeys } from "@/services/escalation.keys";
import { notificationKeys } from "@/services/notification.keys";
import { useAuthStore } from "@/stores/useAuthStore";
import { DashboardLayout as HomeLayout } from "./dashboard/dashboard-layout";
import DashboardLayout from "./dashboard/DashboardLayout";
import Header from "./Header";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/" }));

beforeEach(() => {
  push.mockReset();
  useAuthStore.setState({ role: "lecture", name: "x" });
  // The sidebars ask for the screen width; jsdom has no matchMedia.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const layouts: [string, ReactNode, string][] = [
  ["the user header", <Header key="h" />, "Đăng xuất"],
  ["the dashboard", <DashboardLayout key="d">nội dung</DashboardLayout>, "Đăng xuất"],
  ["the home page", <HomeLayout key="o">nội dung</HomeLayout>, "Đăng xuất"],
];

it.each(layouts)("logging out from %s forgets what the account has read", async (_, ui, label) => {
  vi.spyOn(auth, "LogoutUser").mockResolvedValue({} as never);
  const client = new QueryClient();
  client.setQueryData(notificationKeys.list(true), ["thông báo của tài khoản trước"]);
  client.setQueryData(escalationKeys.session("s1"), ["câu hỏi của tài khoản trước"]);
  let leftAtLogin: number | undefined;
  push.mockImplementation(() => {
    leftAtLogin = client.getQueryCache().getAll().length;
  });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);

  // The two user menus open on hover over the name.
  const name = screen.queryByText("x");
  if (name) await userEvent.hover(name);
  await userEvent.click(await screen.findByText(label));

  await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
  expect(leftAtLogin).toBe(0);
});
