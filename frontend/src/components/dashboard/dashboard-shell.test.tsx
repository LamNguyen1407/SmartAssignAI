import { readdirSync } from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Header from "@/components/Header";
import { useAuthStore } from "@/stores/useAuthStore";
import { DashboardLayout as HomeLayout } from "./dashboard-layout";
import DashboardLayout from "./DashboardLayout";

const nav = vi.hoisted(() => ({ pathname: "/dashboard", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => nav.pathname,
}));

const NAME = "Giảng Viên Mẫu";

beforeEach(() => {
  nav.pathname = "/dashboard";
  nav.push.mockReset();
  useAuthStore.setState({ role: "admin", name: NAME });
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
afterEach(() => vi.unstubAllGlobals());

const renderShell = (ui: ReactElement) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

// The URLs of the pages in src/app; a folder in parentheses is not part of the URL.
const pages = readdirSync(path.resolve("src/app"), { recursive: true, encoding: "utf8" })
  .filter((file) => path.basename(file) === "page.tsx")
  .map((file) => `/${path.dirname(file).split(path.sep).filter((d) => !/^(\(.*\)|\.)$/.test(d)).join("/")}`);

// antd ends `data-menu-id` with the key of the item, and these menus push their key.
const destinations = () => [
  ...[...document.querySelectorAll("[data-menu-id]")].flatMap(
    (item) => /-(\/.*)$/.exec(item.getAttribute("data-menu-id")!)?.[1] ?? [],
  ),
  ...[...document.querySelectorAll("a[href]")].map((link) => link.getAttribute("href")!),
];

describe("the menus", () => {
  it.each([
    ["the user header", <Header key="h" />, 3],
    ["the dashboard", <DashboardLayout key="d">nội dung</DashboardLayout>, 6],
    ["the home page", <HomeLayout key="o">nội dung</HomeLayout>, 2],
  ])("no menu links to a missing page: %s", async (_, ui, count) => {
    renderShell(ui);
    if (document.querySelector("a[href]") === null) {
      await userEvent.hover(screen.getByText(NAME));
      await screen.findByText("Đăng xuất");
    }
    const found = destinations().filter((url) => url !== "/signout");
    expect(found.length).toBeGreaterThanOrEqual(count);
    expect(found.filter((url) => !pages.includes(url))).toEqual([]);
  });
});

it("home greets the signed-in user", () => {
  renderShell(<HomeLayout>nội dung</HomeLayout>);
  expect(screen.getByText(/Welcome back/)).toHaveTextContent(`Welcome back, ${NAME}`);
});

describe("current page is marked", () => {
  const current = () =>
    [...document.querySelectorAll("[aria-current=page]")].map((item) => item.textContent);

  it.each([
    ["/dashboard", ["Tổng quan"]],
    ["/dashboard/assignment", ["Bài tập lớn"]],
    ["/dashboard/assignment/a1/faq", ["Bài tập lớn"]],
    ["/dashboard/escalations", ["Câu hỏi chuyển tới"]],
    ["/dashboard/assessment/s1", []], // the review page is in no menu
  ])("in the dashboard at %s", (pathname, expected) => {
    nav.pathname = pathname;
    renderShell(<DashboardLayout>nội dung</DashboardLayout>);
    expect(current()).toEqual(expected);
    const selected = [...document.querySelectorAll(".ant-menu-item-selected")];
    expect(selected.map((item) => item.textContent)).toEqual(expected);
  });

  it("on the home page", () => {
    nav.pathname = "/";
    renderShell(<HomeLayout>nội dung</HomeLayout>);
    expect(current()).toEqual(["Dashboard"]);
  });
});

// jsdom has no layout: these are the classes that Tailwind turns into the narrow screen.
describe("the dashboard on a narrow screen", () => {
  const renderDashboard = () => renderShell(<DashboardLayout>nội dung</DashboardLayout>);

  it("sidebar is hidden below md, and the content may shrink", () => {
    renderDashboard();
    expect(document.querySelector(".ant-layout-sider")).toHaveClass("max-md:!hidden");
    expect(screen.getByRole("button", { name: "Thu gọn menu" })).toHaveClass("max-md:!hidden");
    expect(screen.getByRole("button", { name: "Mở menu" })).toHaveClass("md:!hidden");
    const content = screen.getByText("nội dung");
    expect(content).toHaveClass("min-w-0");
    expect(content.parentElement).toHaveClass("min-w-0");
  });

  it("opens the menu in a drawer that closes with its button or with a choice", async () => {
    renderDashboard();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const openMenu = async () => {
      await userEvent.click(screen.getByRole("button", { name: "Mở menu" }));
      return within(await screen.findByRole("dialog"));
    };
    await userEvent.click((await openMenu()).getByRole("button", { name: "Đóng menu" }));
    await waitFor(() => expect(document.querySelector(".ant-drawer-open")).toBeNull());
    await userEvent.click((await openMenu()).getByText("Bài tập lớn"));
    expect(nav.push).toHaveBeenCalledExactlyOnceWith("/dashboard/assignment");
    await waitFor(() => expect(document.querySelector(".ant-drawer-open")).toBeNull());
  });
});
