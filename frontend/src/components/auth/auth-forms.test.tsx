import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { toast } from "react-toastify";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import ForgotPassword from "@/app/forgot-password/page";
import ResetPassword from "@/app/reset-password/page";
import { axiosError } from "@/test/axios-error";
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
  ["sign-in", <LoginForm key="l" />, ["Tên đăng nhập hoặc email", "Mật khẩu"]],
  [
    "sign-up",
    <RegisterForm key="r" />,
    ["Họ và tên", "Tên đăng nhập", "Email", "Mật khẩu", "Giới tính", "Số điện thoại", "Ngày sinh"],
  ],
  ["forgotten password", <ForgotPassword key="f" />, ["Email"]],
  ["new password", <ResetPassword key="n" />, ["Mật khẩu mới"]],
];

// The Radix Select calls these, and jsdom does not implement them.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

async function signUp() {
  renderForm(<RegisterForm />);
  await userEvent.type(screen.getByLabelText("Họ và tên"), "Sinh Viên Mẫu");
  await userEvent.type(screen.getByLabelText("Tên đăng nhập"), "sinh_vien_mau");
  await userEvent.type(screen.getByLabelText("Email"), "mau@example.com");
  await userEvent.type(screen.getByLabelText("Mật khẩu"), "Khong!phai2that");
  await userEvent.click(screen.getByLabelText("Giới tính"));
  await userEvent.click(await screen.findByRole("option", { name: "Khác" }));
  await userEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
}

describe("the sign-in forms", () => {
  it.each(FORMS)("name every field of the %s form", (_, ui, labels) => {
    renderForm(ui);
    for (const label of labels) expect(screen.getByLabelText(label)).toBeVisible();
  });

  it.each(FORMS)("link the errors of the %s form to their fields", async (_, ui, labels) => {
    renderForm(ui);
    // The browser itself asks for a `required` field; jsdom does so too and sends nothing.
    document.querySelectorAll("[required]").forEach((input) => input.removeAttribute("required"));
    await userEvent.click(document.querySelector("button[type=submit]")!);
    await waitFor(() => expect(screen.getByLabelText(labels[0])).toBeInvalid());
    for (const label of labels) {
      const field = screen.getByLabelText(label);
      if (["Số điện thoại", "Ngày sinh"].includes(label)) expect(field).toBeValid(); // optional
      else {
        expect(field).toBeInvalid();
        expect(field).toHaveAccessibleDescription(/\S/);
      }
    }
  });

  it.each([
    [<LoginForm key="l" />, ["username", "current-password"]],
    [
      <RegisterForm key="r" />,
      ["name", "username", "email", "new-password", "tel", "bday"],
    ],
    [<ForgotPassword key="f" />, ["email"]],
    [<ResetPassword key="n" />, ["new-password"]],
  ])("tell the browser what it can fill in (%#)", (ui, tokens) => {
    renderForm(ui);
    const inputs = [...document.querySelectorAll("input[autocomplete]")];
    expect(inputs.map((input) => input.getAttribute("autocomplete"))).toEqual(tokens);
  });

  it.each([
    [<LoginForm key="l" />, "Đăng nhập"],
    [<RegisterForm key="r" />, "Đăng ký"],
  ])("have a heading (%#)", (ui, name) => {
    renderForm(ui);
    expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  });

  it("let the keyboard show and hide the new password", async () => {
    renderForm(<ResetPassword />);
    const input = screen.getByLabelText("Mật khẩu mới");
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

  it.each([
    [400, { message: "Invalid username, email or password" }, "Sai tên đăng nhập, email hoặc mật khẩu"],
    [429, { code: "auth_rate_limited" }, "Bạn thử quá nhiều lần, hãy đợi rồi thử lại."],
  ])("tell in Vietnamese why the sign-in failed (%i)", async (status, body, text) => {
    vi.spyOn(auth, "LoginUser").mockRejectedValue(axiosError(status, body));
    const error = vi.spyOn(toast, "error").mockReturnValue("t");
    renderForm(<LoginForm />);
    await userEvent.type(screen.getByLabelText("Tên đăng nhập hoặc email"), "mau");
    await userEvent.type(screen.getByLabelText("Mật khẩu"), "sai");
    await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
    await waitFor(() => expect(error).toHaveBeenCalledExactlyOnceWith(text));
  });

  it("ask in Vietnamese for what is missing", async () => {
    renderForm(<RegisterForm />);
    await userEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    expect(await screen.findByText("Họ và tên cần ít nhất 2 ký tự")).toBeVisible();
    expect(screen.getAllByText("Chọn giới tính")).toHaveLength(2); // the placeholder and the error
  });
});
