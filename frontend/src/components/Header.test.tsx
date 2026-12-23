import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import Header from "./Header";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const initial = useAuthStore.getState();
beforeEach(() => useAuthStore.setState({ name: "SV A", role: "student" }));
afterEach(() => {
  push.mockClear();
  act(() => useAuthStore.setState(initial, true));
});

function renderHeader() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Header />
      <textarea aria-label="Câu hỏi" />
    </QueryClientProvider>,
  );
}

const trigger = () => screen.getByRole("button", { name: /SV A/ });

describe("Header user menu", () => {
  it("opens with Tab and Enter, closes with Esc and gives the focus back", async () => {
    renderHeader();
    await userEvent.tab();
    expect(trigger()).toHaveFocus();
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    expect(trigger()).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(menu).toContainElement(document.activeElement as HTMLElement));
    await userEvent.keyboard("{Escape}");
    expect(trigger()).toHaveFocus();
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
  });

  // The arrow keys need a layout, which jsdom does not have.
  it("goes to the focused item with Enter without focusing the trigger", async () => {
    renderHeader();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const [first] = await screen.findAllByRole("menuitem");
    await waitFor(() => expect(first).toHaveFocus());
    // antd reads `which`, which user-event does not set.
    fireEvent.keyDown(first, { key: "Enter", keyCode: 13, which: 13 });
    expect(push).toHaveBeenCalledExactlyOnceWith("/profile");
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    // In a browser the rest of this key press would open the menu again.
    expect(trigger()).not.toHaveFocus();
  });

  it("opens on hover without taking the focus from the text being typed", async () => {
    renderHeader();
    const composer = screen.getByRole("textbox", { name: "Câu hỏi" });
    await userEvent.click(composer);
    await userEvent.hover(screen.getByText("Sinh viên"));
    await screen.findByRole("menu");
    // autoFocus would move the focus a few frames after the opening.
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect(composer).toHaveFocus();
    await userEvent.click(await screen.findByRole("menuitem", { name: /Tự kiểm tra bài/ }));
    expect(push).toHaveBeenCalledExactlyOnceWith("/self-check");
  });
});
