import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import HomePage from "./page";

vi.mock("@/components/dashboard/dashboard-layout", () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => children,
}));

it.each([
  ["lecture", true],
  ["admin", true],
  ["user", false],
])("shows role %s the way to the dashboard: %s", (role, shown) => {
  useAuthStore.setState({ role });
  render(<HomePage />);
  const link = screen.queryByRole("link", { name: "Bảng điều khiển" });
  if (shown) expect(link).toHaveAttribute("href", "/dashboard");
  else expect(link).not.toBeInTheDocument();
});
