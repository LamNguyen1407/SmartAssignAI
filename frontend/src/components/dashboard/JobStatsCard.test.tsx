import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/(dashboard)/dashboard/page";
import axiosClient from "@/config/axios.config";
import { ApiError, API_ERROR_MESSAGES } from "@/lib/api-error";
import { fetchJobStats, type JobStatsView } from "@/services/jobStats.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { readJsonFixture } from "@/test/fixtures";
import { JobStatsCard } from "./JobStatsCard";

afterEach(() => vi.restoreAllMocks());

const f8 = readJsonFixture<JobStatsView>("job-stats.json");

// jobStatsQueryOptions lives beside fetchJobStats, so the boundary to fake is axios.
function serve(data: JobStatsView) {
  return vi.spyOn(axiosClient, "get").mockResolvedValue({ data } as never);
}

function renderWith(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

// The text of a cell, found by the row's type and the column's status.
async function cell(type: string, status: string): Promise<string | null> {
  const row = (await screen.findByText(type)).closest("tr") as HTMLTableRowElement;
  const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
  return within(row).getAllByRole("cell")[headers.indexOf(status)].textContent;
}

describe("fetchJobStats", () => {
  it("reads the admin route", async () => {
    const get = serve(f8);
    await expect(fetchJobStats()).resolves.toEqual(f8);
    expect(get).toHaveBeenCalledWith("/admin/jobs/stats");
  });
});

describe("JobStatsCard", () => {
  it("counts the jobs by type and status, zero when absent (F-M4-8)", async () => {
    serve(f8);
    renderWith(<JobStatsCard />);
    expect(await cell("Kiểm tra bài", "Đang chờ")).toMatch(/^2chờ lâu nhất từ /);
    expect(await cell("Kiểm tra bài", "Thất bại")).toBe("0");
    expect(await cell("Nạp tài liệu", "Thành công")).toBe("5");
    expect(await cell("Nạp tài liệu", "Đang chờ")).toBe("0");
  });

  it("shows an unknown type by its own name", async () => {
    serve({
      counts: [{ type: "report", status: "running", count: 1, oldestCreatedAt: "2026-12-11T08:02:00Z" }],
    });
    renderWith(<JobStatsCard />);
    expect(await cell("report", "Đang chạy")).toBe("1");
  });

  it("shows the empty sentence", async () => {
    serve({ counts: [] });
    renderWith(<JobStatsCard />);
    expect(await screen.findByText("Chưa có job nào.")).toBeInTheDocument();
  });

  it("explains a failure and loads again on request", async () => {
    const get = vi
      .spyOn(axiosClient, "get")
      .mockRejectedValueOnce(new ApiError(503, "ai_unavailable"))
      .mockResolvedValue({ data: f8 } as never);
    renderWith(<JobStatsCard />);
    expect(await screen.findByText(API_ERROR_MESSAGES.ai_unavailable)).toBeInTheDocument();
    expect(screen.queryByText("Chưa có job nào.")).not.toBeInTheDocument();
    // The spinner of the finished request still adds "loading" to the name.
    await userEvent.click(screen.getByRole("button", { name: /Làm mới/ }));
    expect(await screen.findByText("Kiểm tra bài")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText(API_ERROR_MESSAGES.ai_unavailable)).not.toBeInTheDocument(),
    );
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe("DashboardPage", () => {
  it("shows the card to an admin", async () => {
    serve(f8);
    useAuthStore.setState({ role: "admin" });
    renderWith(<DashboardPage />);
    expect(await screen.findByText("Kiểm tra bài")).toBeInTheDocument();
  });

  it("invites a lecturer to the assignments and does not ask for the counts", () => {
    const get = serve(f8);
    useAuthStore.setState({ role: "lecture" });
    renderWith(<DashboardPage />);
    expect(screen.getByRole("link", { name: "Bài tập lớn" })).toHaveAttribute(
      "href",
      "/dashboard/assignment",
    );
    expect(get).not.toHaveBeenCalled();
  });
});
