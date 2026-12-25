import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import * as auth from "@/services/auth.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { axiosError } from "@/test/axios-error";
import ClientAuthWrapper from "./AuthWrapper";

const nav = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/services/auth.service");
vi.mock("@/components/loading/Loading", () => ({ default: () => null })); // its CSS needs PostCSS

const page = (
  <ClientAuthWrapper>
    <p>nội dung</p>
  </ClientAuthWrapper>
);

beforeEach(() => {
  nav.pathname = "/dashboard";
  useAuthStore.setState(useAuthStore.getInitialState());
});

it("does not take a lecturer for a student when the account cannot be read", async () => {
  vi.mocked(auth.checkAuth).mockRejectedValueOnce(axiosError(503, {}));
  render(page);
  expect(await screen.findByText("Hệ thống đang bận, vui lòng thử lại")).toBeInTheDocument();
  expect(screen.queryByText("nội dung")).not.toBeInTheDocument();
  const user = { userId: "u1", role: "lecture", name: "Giảng Viên Mẫu" };
  vi.mocked(auth.checkAuth).mockResolvedValueOnce({ data: { user } } as never);
  await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  expect(await screen.findByText("nội dung")).toBeInTheDocument();
});

it("keeps the login page open when the account cannot be read", async () => {
  nav.pathname = "/login";
  vi.mocked(auth.checkAuth).mockRejectedValueOnce(axiosError(503, {}));
  render(page);
  expect(await screen.findByText("nội dung")).toBeInTheDocument();
});

it.each([400, 401])("leaves a visitor to the page after a %i", async (status) => {
  vi.mocked(auth.checkAuth).mockRejectedValueOnce(axiosError(status, {}));
  render(page);
  expect(await screen.findByText("nội dung")).toBeInTheDocument();
});
