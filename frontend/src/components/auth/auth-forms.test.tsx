import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ForgotPassword from "@/app/forgot-password/page";
import ResetPassword from "@/app/reset-password/page";
import LoginForm from "./LoginForm";
import RegisterForm from "./RegisterForm";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams("token=t"),
}));

afterEach(() => vi.restoreAllMocks());

function renderForm(ui: ReactNode) {
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
}

const FORMS: [string, ReactNode, string[]][] = [
  ["sign-in", <LoginForm key="l" />, ["Username or Email", "Password"]],
  [
    "sign-up",
    <RegisterForm key="r" />,
    ["Full Name", "Username", "Email", "Password", "Gender", "Phone Number", "Date of Birth"],
  ],
  ["forgotten password", <ForgotPassword key="f" />, ["Email"]],
  ["new password", <ResetPassword key="n" />, ["New Password"]],
];

describe("the sign-in forms", () => {
  it.each(FORMS)("name every field of the %s form", (_, ui, labels) => {
    renderForm(ui);
    for (const label of labels) expect(screen.getByLabelText(label)).toBeVisible();
  });

  it("let the keyboard show and hide the new password", async () => {
    renderForm(<ResetPassword />);
    const input = screen.getByLabelText("New Password");
    await userEvent.tab();
    await userEvent.tab();
    const toggle = screen.getByRole("button", { name: "Hiện mật khẩu" });
    expect(toggle).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(input).toHaveAttribute("type", "text");
    expect(toggle).toHaveAccessibleName("Ẩn mật khẩu");
  });
});
