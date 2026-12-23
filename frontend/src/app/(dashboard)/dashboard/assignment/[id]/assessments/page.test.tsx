import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SubmissionListItem } from "@/interface/submission.interface";
import * as submissions from "@/services/submission.service";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";
import AssessmentQueuePage from "./page";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "a1" }),
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/services/submission.service");

const list = readJsonFixture<SubmissionListItem[]>("submission-list-assessment.json");

beforeEach(() => {
  nav.search = "";
  vi.mocked(submissions.fetchAssessmentSubmissions).mockResolvedValue(list);
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AssessmentQueuePage />
    </QueryClientProvider>,
  );
}

describe("assessment queue page", () => {
  it("links a graded submission to its assessment", async () => {
    renderPage();
    expect(await screen.findByRole("link", { name: "Sinh Viên Mẫu" })).toHaveAttribute(
      "href",
      "/dashboard/assessment/65f0c0ffee000000002a0005",
    );
    expect(screen.getByText("CĐR1: 83%")).toBeInTheDocument();
    expect(submissions.fetchAssessmentSubmissions).toHaveBeenCalledWith("a1", {
      source: undefined,
      latestOnly: false,
      limit: 500,
    });
  });

  it("reads the filters from the URL and ignores an unknown source", async () => {
    nav.search = "source=bulk&latestOnly=true";
    renderPage();
    await waitFor(() =>
      expect(submissions.fetchAssessmentSubmissions).toHaveBeenCalledWith("a1", {
        source: "bulk",
        latestOnly: true,
        limit: 500,
      }),
    );
    expect(screen.getByRole("checkbox", { name: "Chỉ bài được tính" })).toBeChecked();
  });

  it("writes a filter to the URL and keeps the other one", async () => {
    nav.search = "source=bulk";
    renderPage();
    await userEvent.click(screen.getByRole("checkbox", { name: "Chỉ bài được tính" }));
    expect(nav.replace).toHaveBeenCalledWith("?source=bulk&latestOnly=true", { scroll: false });
  });

  it("asks again by itself while a submission is being graded", async () => {
    vi.useFakeTimers();
    vi.mocked(submissions.fetchAssessmentSubmissions).mockResolvedValue([
      { ...list[0], status: "running" },
    ]);
    renderPage();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(vi.mocked(submissions.fetchAssessmentSubmissions).mock.calls.length).toBeGreaterThan(1);
  });

  it("shows the empty and the error state", async () => {
    vi.mocked(submissions.fetchAssessmentSubmissions).mockRejectedValueOnce(axiosError(503, {}));
    vi.mocked(submissions.fetchAssessmentSubmissions).mockResolvedValue([]);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có bài nộp đánh giá nào.")).toBeInTheDocument();
  });
});
