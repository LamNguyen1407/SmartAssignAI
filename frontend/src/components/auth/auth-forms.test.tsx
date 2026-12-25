import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import ForgotPassword from "@/app/forgot-password/page";
import ResetPassword from "@/app/reset-password/page";
import * as auth from "@/services/auth.service";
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

// The Radix Select calls these, and jsdom does not implement them.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

async function signUp() {
  renderForm(<RegisterForm />);
  await userEvent.type(screen.getByLabelText("Full Name"), "Sinh Viên Mẫu");
  await userEvent.type(screen.getByLabelText("Username"), "sinh_vien_mau");
  await userEvent.type(screen.getByLabelText("Email"), "mau@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "Khong!phai2that");
  await userEvent.click(screen.getByLabelText("Gender"));
  await userEvent.click(await screen.findByRole("option", { name: "Other" }));
  await userEvent.click(screen.getByRole("button", { name: "Create Account" }));
}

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

  it("keep the new password out of the console", async () => {
    const signup = vi.spyOn(auth, "RegisterUser").mockResolvedValue({} as never);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await signUp();
    await waitFor(() => expect(signup).toHaveBeenCalledTimes(1));
    expect(log).not.toHaveBeenCalled();
  });
});
