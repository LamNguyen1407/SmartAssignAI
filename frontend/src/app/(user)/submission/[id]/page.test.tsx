import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SubmissionView } from "@/interface/submission.interface";
import { submissionKeys } from "@/services/submission.keys";
import * as submissions from "@/services/submission.service";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";
import SubmissionPage from "./page";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "s1" }) }));
vi.mock("@/services/submission.service");
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

const released = readJsonFixture<SubmissionView>("submission-view-released.json");
const received: SubmissionView = {
  ...released,
  status: "queued",
  assessmentStatus: "pending",
  report: null,
};
const selfCheck = readJsonFixture<SubmissionView>("submission-view-done.json");
const RECEIVED = "Đã nhận bài. Báo cáo hiện khi giảng viên công bố.";

function renderPage() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <SubmissionPage />
    </QueryClientProvider>,
  );
  return client;
}

describe("SubmissionPage", () => {
  it("shows the released report", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(released);
    renderPage();
    expect(await screen.findByText("Nhóm test ẩn: 3/4 test đạt")).toBeInTheDocument();
    expect(submissions.fetchSubmission).toHaveBeenCalledWith("s1");
    expect(screen.queryByText(RECEIVED)).not.toBeInTheDocument();
  });

  it("only says that the submission was received, until the student refreshes", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(received);
    renderPage();
    expect(await screen.findByText(RECEIVED)).toBeInTheDocument();
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(released);
    await userEvent.click(screen.getByRole("button", { name: "Làm mới" }));
    expect(await screen.findByText("Nhóm test ẩn: 3/4 test đạt")).toBeInTheDocument();
  });

  it("shows nothing of a failed grading before the release", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue({
      ...received,
      status: "failed",
      error: { code: "internal_error", message: "RAW" },
    });
    renderPage();
    expect(await screen.findByText(RECEIVED)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/internal_error|RAW|lỗi/i);
  });

  it("does not poll before the release", async () => {
    vi.useFakeTimers();
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(received);
    renderPage();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByText(RECEIVED)).toBeInTheDocument();
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(1);
  });

  it("sends a self-check back to its own page", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(selfCheck);
    renderPage();
    expect(
      await screen.findByRole("link", { name: "Mở trang tự kiểm tra" }),
    ).toHaveAttribute("href", "/self-check");
    expect(screen.queryByText(RECEIVED)).not.toBeInTheDocument();
  });

  it("explains an unknown submission and retries on demand", async () => {
    vi.mocked(submissions.fetchSubmission).mockRejectedValueOnce(axiosError(404, {}));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Không tìm thấy");
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(received);
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText(RECEIVED)).toBeInTheDocument();
  });

  it("removes the report when the server no longer gives it to this account", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(released);
    const client = renderPage();
    await screen.findByText("Nhóm test ẩn: 3/4 test đạt");
    vi.mocked(submissions.fetchSubmission).mockRejectedValue(axiosError(404, {}));
    await act(() => client.invalidateQueries({ queryKey: submissionKeys.detail("s1") }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Không tìm thấy");
    expect(screen.queryByText("Nhóm test ẩn: 3/4 test đạt")).not.toBeInTheDocument();
  });

  it("keeps the report when a later refresh is throttled", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(released);
    const client = renderPage();
    await screen.findByText("Nhóm test ẩn: 3/4 test đạt");
    vi.useFakeTimers();
    vi.mocked(submissions.fetchSubmission).mockRejectedValue(axiosError(429, {}));
    await act(async () => {
      void client.invalidateQueries({ queryKey: submissionKeys.detail("s1") });
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Nhóm test ẩn: 3/4 test đạt")).toBeInTheDocument();
  });
});
