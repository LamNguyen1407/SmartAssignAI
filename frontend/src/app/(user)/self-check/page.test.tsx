import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssignmentView } from "@/interface/assignment.interface";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import type { SubmissionListItem, SubmissionView } from "@/interface/submission.interface";
import * as assignments from "@/services/assignment.service";
import * as checkConfig from "@/services/checkConfig.service";
import * as submissions from "@/services/submission.service";
import { useChatDraftStore } from "@/stores/useChatDraftStore";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";
import SelfCheckPage from "./page";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");
const other: AssignmentView = { ...f8, id: "65f0c0ffee000000000b0009", title: "Bài khác" };
const config = readJsonFixture<CheckConfigView>("check-config-view.json");
const list = readJsonFixture<SubmissionListItem[]>("submission-list.json");
const done = readJsonFixture<SubmissionView>("submission-view-done.json");
const running: SubmissionView = { ...done, status: "running", stage: "tests", checkResult: null };

// The Radix Select calls these, and jsdom does not implement them.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  vi.spyOn(assignments, "fetchOpenAssignments").mockResolvedValue([f8, other]);
  vi.spyOn(checkConfig, "fetchCheckConfig").mockResolvedValue(config);
  vi.spyOn(submissions, "fetchSelfCheckSubmissions").mockResolvedValue(list);
  vi.spyOn(submissions, "fetchSelfCheckQuota").mockResolvedValue({
    used: 1,
    limit: 10,
    remaining: 9,
    resetAt: "2026-12-11T17:00:00.000Z",
  });
  vi.spyOn(submissions, "fetchSubmission").mockResolvedValue(done);
  vi.spyOn(submissions, "fetchOwnAssessments").mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  push.mockClear();
  useChatDraftStore.getState().clearDraft();
  vi.restoreAllMocks();
});

function renderPage(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  render(
    <QueryClientProvider client={client}>
      <SelfCheckPage />
    </QueryClientProvider>,
  );
}

async function choose(title: string) {
  const select = await screen.findByRole("combobox", { name: "Bài tập lớn" });
  await waitFor(() => expect(select).toBeEnabled());
  await userEvent.click(select);
  await userEvent.click(await screen.findByRole("option", { name: new RegExp(title) }));
}

const history = () => screen.findByRole("list", { name: "Các lần kiểm tra trước" });

async function upload() {
  await userEvent.upload(
    await screen.findByLabelText("Chọn tệp bài làm"),
    new File(["int f();"], "charging.cpp"),
  );
}

describe("SelfCheckPage", () => {
  it("shows the form and the history of the chosen assignment", async () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Tự kiểm tra bài làm" })).toBeInTheDocument();
    await choose(f8.title);
    expect(await screen.findByText("Tệp phải nộp: charging.cpp")).toBeInTheDocument();
    expect(within(await history()).getAllByRole("button")).toHaveLength(2);
    expect(checkConfig.fetchCheckConfig).toHaveBeenCalledWith(f8.id);
  });

  it("leads to the assessment of the chosen assignment and says how its memory check differs", async () => {
    renderPage();
    expect(screen.queryByRole("link", { name: "Nộp để đánh giá" })).not.toBeInTheDocument();
    await choose(f8.title);
    expect(screen.getByRole("link", { name: "Nộp để đánh giá" })).toHaveAttribute(
      "href",
      `/assignment/${f8.id}/assessment`,
    );
    expect(
      screen.getByText(/không dùng _exit, quick_exit\) và không can thiệp vào công cụ kiểm bộ nhớ/),
    ).toBeInTheDocument();
  });

  it("lists the submissions for assessment even when no assignment is open", async () => {
    vi.mocked(assignments.fetchOpenAssignments).mockResolvedValue([]);
    vi.mocked(submissions.fetchOwnAssessments).mockResolvedValue([
      {
        ...list[1],
        mode: "assessment",
        assessmentStatus: "released",
        assignmentId: f8.id,
        assignmentTitle: "Bài đã lưu trữ",
      },
    ]);
    renderPage();
    const own = await screen.findByRole("list", { name: "Bài đã nộp để đánh giá" });
    expect(own).toHaveTextContent("Bài đã lưu trữ");
    expect(within(own).getByRole("link", { name: /Xem báo cáo/ })).toHaveAttribute(
      "href",
      `/submission/${list[1].id}`,
    );
  });

  it("opens an earlier submission from the history", async () => {
    renderPage();
    await choose(f8.title);
    const item = within(await history()).getAllByRole("button")[1];
    expect(item).toHaveTextContent("Xong");
    expect(item).toHaveTextContent("2/3 test");
    await userEvent.click(item);
    expect(await screen.findByText("Đạt 2/3 test")).toBeInTheDocument();
    expect(submissions.fetchSubmission).toHaveBeenCalledWith(list[1].id);
    expect(item).toHaveAttribute("aria-current", "true");
  });

  it("polls a submitted check every 2 s, stops when done and refreshes the history", async () => {
    const queued: SubmissionView = { ...running, status: "queued", stage: "queued" };
    vi.spyOn(submissions, "submitSelfCheck").mockResolvedValue(queued);
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(running);
    const pendingItem: SubmissionListItem = {
      ...list[1],
      status: "running",
      stage: "tests",
      summary: null,
    };
    renderPage();
    await choose(f8.title);
    await history();
    await upload();
    vi.mocked(submissions.fetchSelfCheckSubmissions).mockResolvedValue([pendingItem]);

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Kiểm tra bài" }));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByRole("status")).toHaveTextContent("Chạy test");
    const before = vi.mocked(submissions.fetchSubmission).mock.calls.length;

    vi.mocked(submissions.fetchSubmission).mockResolvedValue(done);
    vi.mocked(submissions.fetchSelfCheckSubmissions).mockResolvedValue(list);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(before);
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(before + 1);
    expect(screen.getByText("Đạt 2/3 test")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /2\/3 test/ })).toHaveLength(1);

    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(before + 1);
  });

  it("drops the pending result when another assignment is chosen", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(running);
    renderPage();
    await choose(f8.title);
    await userEvent.click(within(await history()).getAllByRole("button")[1]);
    expect(await screen.findByRole("status")).toHaveTextContent("Chạy test");
    await choose(other.title);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("does not open a submission that finishes sending after the switch", async () => {
    let finish: (v: SubmissionView) => void = () => {};
    vi.spyOn(submissions, "submitSelfCheck").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderPage();
    await choose(f8.title);
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "Kiểm tra bài" }));
    await choose(other.title);
    await act(async () => finish(running));
    expect(submissions.fetchSubmission).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("says when no assignment is open", async () => {
    vi.mocked(assignments.fetchOpenAssignments).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText("Chưa có bài tập lớn nào đang mở.")).toBeInTheDocument();
  });

  it("says when there is no earlier check", async () => {
    vi.mocked(submissions.fetchSelfCheckSubmissions).mockResolvedValue([]);
    renderPage();
    await choose(f8.title);
    expect(await screen.findByText("Chưa có lần kiểm tra nào.")).toBeInTheDocument();
  });

  it("offers a retry when the configuration cannot be loaded", async () => {
    vi.mocked(checkConfig.fetchCheckConfig).mockRejectedValueOnce(new Error("SECRET"));
    renderPage();
    await choose(f8.title);
    expect(await screen.findByRole("alert")).not.toHaveTextContent("SECRET");
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Tệp phải nộp: charging.cpp")).toBeInTheDocument();
  });

  it("offers a retry when the submission cannot be loaded", async () => {
    vi.mocked(submissions.fetchSubmission).mockRejectedValueOnce(axiosError(404, {}));
    renderPage();
    await choose(f8.title);
    await userEvent.click(within(await history()).getAllByRole("button")[1]);
    await userEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Đạt 2/3 test")).toBeInTheDocument();
  });

  // Submits, so the page holds a running check, with the app's default QueryClient.
  async function submitWithFakeTimers() {
    vi.spyOn(submissions, "submitSelfCheck").mockResolvedValue(running);
    renderPage(new QueryClient());
    await choose(f8.title);
    await history();
    await upload();
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Kiểm tra bài" }));
    await act(async () => vi.advanceTimersByTimeAsync(100));
  }

  it("makes one request for a constant 404 and shows only the error", async () => {
    vi.mocked(submissions.fetchSubmission).mockRejectedValue(axiosError(404, {}));
    await submitWithFakeTimers();
    await act(async () => vi.advanceTimersByTimeAsync(600_000));
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Không tìm thấy");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("429 is retried by the query", async () => {
    vi.mocked(submissions.fetchSubmission).mockRejectedValue(axiosError(429, {}));
    await submitWithFakeTimers();
    await act(async () => vi.advanceTimersByTimeAsync(600_000));
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(4);
  });

  it("backs off on server errors, gives up, and polls again after Thử lại", async () => {
    vi.mocked(submissions.fetchSubmission).mockRejectedValue(axiosError(503, {}));
    await submitWithFakeTimers();
    expect(screen.getByRole("status")).toHaveTextContent("Chạy test");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(600_000));
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // The retry button shows progress, and a second click asks for nothing more.
    let answer = (_: SubmissionView) => {};
    vi.mocked(submissions.fetchSubmission).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    const retry = screen.getByRole("button", { name: "Thử lại" });
    fireEvent.click(retry);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(retry).toBeDisabled();
    expect(retry.querySelector(".animate-spin")).toBeInTheDocument();
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(running);
    await act(async () => answer(running));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByRole("status")).toHaveTextContent("Chạy test");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(done);
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(submissions.fetchSubmission).toHaveBeenCalledTimes(6);
    expect(screen.getByText("Đạt 2/3 test")).toBeInTheDocument();
  });

  const result = () => screen.findByRole("region", { name: "Kết quả" });

  it("moves to the result opened from the history, also when it is opened again", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    renderPage();
    await choose(f8.title);
    const item = within(await history()).getAllByRole("button")[1];
    scroll.mockClear();
    await userEvent.click(item);
    expect(await result()).toHaveFocus();
    expect(scroll.mock.contexts).toEqual([await result()]);

    await userEvent.click(item);
    expect(await result()).toHaveFocus();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("moves to the result after a submit", async () => {
    vi.spyOn(submissions, "submitSelfCheck").mockResolvedValue(done);
    renderPage();
    await choose(f8.title);
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "Kiểm tra bài" }));
    expect(await result()).toHaveFocus();
  });

  it("leaves the focus with a student who is typing when the submit is answered", async () => {
    let finish: (v: SubmissionView) => void = () => {};
    vi.spyOn(submissions, "submitSelfCheck").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderPage();
    await choose(f8.title);
    await upload();
    await userEvent.click(screen.getByRole("button", { name: "Kiểm tra bài" }));
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const field = document.body.appendChild(document.createElement("textarea"));
    try {
      field.focus();
      await act(async () => finish(done));
      expect(await result()).toBeInTheDocument();
      expect(field).toHaveFocus();
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      field.remove();
    }
  });

  it("polls a waiting check less and less often and says after a minute that one may leave", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(running);
    await submitWithFakeTimers();
    const requestsIn = async (ms: number) => {
      const before = vi.mocked(submissions.fetchSubmission).mock.calls.length;
      await act(async () => vi.advanceTimersByTimeAsync(ms));
      return vi.mocked(submissions.fetchSubmission).mock.calls.length - before;
    };
    await requestsIn(50_000);
    expect(await requestsIn(8_000)).toBe(4);
    expect(screen.queryByText(/có thể rời trang/)).not.toBeInTheDocument();
    await requestsIn(12_000);
    expect(screen.getByRole("status")).toHaveTextContent(/có thể rời trang/);
    expect(await requestsIn(60_000)).toBe(12);
    await requestsIn(180_000);
    expect(await requestsIn(60_000)).toBe(4);

    vi.mocked(submissions.fetchSubmission).mockResolvedValue(done);
    await requestsIn(15_000);
    expect(screen.getByText("Đạt 2/3 test")).toBeInTheDocument();
    expect(screen.queryByText(/có thể rời trang/)).not.toBeInTheDocument();
    expect(await requestsIn(60_000)).toBe(0);
  });

  it("shows a waiting check that the server gives up on as failed, in its own words", async () => {
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(running);
    await submitWithFakeTimers();
    vi.mocked(submissions.fetchSubmission).mockResolvedValue({
      ...running,
      status: "failed",
      error: { code: "internal_error", message: "SECRET" },
    });
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Hệ thống chấm gặp lỗi; hãy nộp lại sau.",
    );
    expect(document.body).not.toHaveTextContent("SECRET");
  });

  it("shows the run given back when the opened check fails", async () => {
    const quota = { used: 10, limit: 10, remaining: 0, resetAt: "2026-12-11T17:00:00.000Z" };
    vi.mocked(submissions.fetchSelfCheckQuota).mockResolvedValue(quota);
    vi.mocked(submissions.fetchSubmission).mockResolvedValue(running);
    renderPage();
    await choose(f8.title);
    expect(await screen.findByText(/Còn 0\/10/)).toBeInTheDocument();
    const item = within(await history()).getAllByRole("button")[1];

    vi.useFakeTimers();
    fireEvent.click(item);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByRole("status")).toHaveTextContent("Chạy test");
    expect(submissions.fetchSelfCheckQuota).toHaveBeenCalledTimes(1);

    vi.mocked(submissions.fetchSelfCheckQuota).mockResolvedValue({
      ...quota,
      used: 9,
      remaining: 1,
    });
    vi.mocked(submissions.fetchSubmission).mockResolvedValue({
      ...running,
      status: "failed",
      error: { code: "internal_error", message: "" },
    });
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(screen.getByText(/Còn 1\/10/)).toBeInTheDocument();
    expect(submissions.fetchSelfCheckQuota).toHaveBeenCalledTimes(2);
  });

  it("carries one failure into the chat", async () => {
    renderPage();
    await choose(f8.title);
    await userEvent.click(within(await history()).getAllByRole("button")[1]);
    const row = (await screen.findByText("edge-lines")).closest("li");
    if (!row) throw new Error("no row for edge-lines");
    await userEvent.click(within(row).getByRole("button", { name: "Hỏi chatbot về lỗi này" }));
    expect(useChatDraftStore.getState().draft).toEqual({
      assignmentId: f8.id,
      question: expect.stringContaining("edge-lines"),
    });
    expect(push).toHaveBeenCalledExactlyOnceWith("/chat");
  });
});
