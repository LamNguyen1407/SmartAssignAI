import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import Layout from "./layout";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

beforeEach(() => replace.mockReset());

it.each(["lecture", "admin"])("shows the dashboard to role %s", (role) => {
  useAuthStore.setState({ user: "u1", role });
  render(<Layout>nội dung</Layout>);
  expect(screen.getByText("nội dung")).toBeInTheDocument();
  expect(replace).not.toHaveBeenCalled();
});

// The middleware lets a session without an access token pass, whatever its role is.
it("sends a student to /403 without loading the page", async () => {
  useAuthStore.setState({ user: "u1", role: "user" });
  render(<Layout>nội dung</Layout>);
  await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith("/403"));
  expect(screen.queryByText("nội dung")).not.toBeInTheDocument();
});
