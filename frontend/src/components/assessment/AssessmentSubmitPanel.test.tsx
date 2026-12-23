import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import type {
  OwnAssessmentItem,
  SubmissionListItem,
  SubmissionView,
} from "@/interface/submission.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import * as checkConfig from "@/services/checkConfig.service";
import * as submissions from "@/services/submission.service";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";
import { AssessmentSubmitPanel } from "./AssessmentSubmitPanel";
import { OwnAssessmentList } from "./MyAssessmentList";

vi.mock("@/services/checkConfig.service");
vi.mock("@/services/submission.service");

const config = readJsonFixture<CheckConfigView>("check-config-view.json");
const released = readJsonFixture<SubmissionView>("submission-view-released.json");
// What the submitter sees before the release (D54).
const received: SubmissionView = {
  ...released,
  id: "65f0c0ffee000000000a0009",
  status: "queued",
  assessmentStatus: "pending",
  report: null,
};
const file = new File(["int f();"], "charging.cpp");

const own = (view: SubmissionView, assignmentTitle: string): OwnAssessmentItem => ({
  ...item(view),
  assignmentId: view.assignmentId,
  assignmentTitle,
});

function item(view: SubmissionView, over: Partial<SubmissionListItem> = {}): SubmissionListItem {
  return {
    id: view.id,
    mode: "assessment",
    source: "student",
    status: view.status,
    stage: null,
    files: [{ name: "charging.cpp" }],
    summary: null,
    errorCode: null,
    createdAt: view.createdAt,
    isLatest: view.isLatest,
    assessmentStatus: view.assessmentStatus,
    studentLabel: null,
    assessmentId: null,
    outcomeSummary: null,
    ...over,
  };
}

// The two services above are mocked, so only the consent still reaches axios.
const agreed = { data: { consentedAt: "2026-12-24T00:00:00Z", version: 3 } };
const notAgreed = { data: { consentedAt: null, version: 3 } };
const getConsent = vi.spyOn(axiosClient, "get");
const giveConsent = vi.spyOn(axiosClient, "post");

beforeEach(() => {
  getConsent.mockResolvedValue(agreed);
  vi.mocked(checkConfig.fetchCheckConfig).mockResolvedValue(config);
  vi.mocked(submissions.fetchMyAssessments).mockResolvedValue([]);
  vi.mocked(submissions.fetchOwnAssessments).mockResolvedValue([]);
  vi.spyOn(toast, "success").mockReturnValue("t");
});
afterEach(() => vi.resetAllMocks());

function renderPanel(ui = <AssessmentSubmitPanel assignmentId="a1" />) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {ui}
    </QueryClientProvider>,
  );
}

const input = () => screen.findByLabelText("Chọn tệp bài làm");
const button = () => screen.getByRole("button", { name: "Nộp để đánh giá" });

async function submitFile() {
  await userEvent.upload(await input(), file);
  await userEvent.click(button());
}

describe("AssessmentSubmitPanel: consent", () => {
  it("asks for the consent before anything can be submitted", async () => {
    getConsent.mockResolvedValueOnce(notAgreed);
    giveConsent.mockResolvedValue(agreed);
    renderPanel();
    const accept = await screen.findByRole("button", { name: "Tôi đồng ý" });
    expect(screen.queryByRole("button", { name: "Nộp để đánh giá" })).not.toBeInTheDocument();
    await userEvent.click(accept);
    expect(await screen.findByRole("button", { name: "Nộp để đánh giá" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tôi đồng ý" })).not.toBeInTheDocument();
  });

  it("asks again when the server no longer accepts the consent", async () => {
    vi.mocked(submissions.submitForAssessment).mockRejectedValue(
      axiosError(409, { statusCode: 409, code: "llm_consent_required" }),
    );
    renderPanel();
    await input();
    getConsent.mockResolvedValue(notAgreed);
    await submitFile();
    expect(await screen.findByRole("button", { name: "Tôi đồng ý" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers a retry when the consent cannot be read", async () => {
    getConsent.mockRejectedValueOnce(new Error("SECRET"));
    renderPanel();
    expect(await screen.findByRole("alert")).not.toHaveTextContent("SECRET");
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await input()).toBeInTheDocument();
  });
});

describe("AssessmentSubmitPanel: form", () => {
  it("submits once for a double click, then reads the list again", async () => {
    let finish: (v: SubmissionView) => void = () => {};
    vi.mocked(submissions.submitForAssessment).mockImplementation(
      () => new Promise((resolve) => (finish = resolve)),
    );
    renderPanel();
    await userEvent.upload(await input(), file);
    const target = button();
    act(() => {
      target.click();
      target.click();
    });
    await waitFor(() => expect(button()).toBeDisabled());
    expect(submissions.submitForAssessment).toHaveBeenCalledExactlyOnceWith("a1", [file]);
    vi.mocked(submissions.fetchMyAssessments).mockResolvedValue([item(received)]);
    await act(async () => finish(received));
    expect(toast.success).toHaveBeenCalledWith("Đã nhận bài. Báo cáo hiện khi giảng viên công bố.");
    expect(await screen.findByText("Đã nhận")).toBeInTheDocument();
    expect(button()).toBeEnabled();
  });

  it("says when the earlier result is reused", async () => {
    vi.mocked(submissions.submitForAssessment).mockResolvedValue({ ...received, reused: true });
    renderPanel();
    await submitFile();
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Bài này giống lần nộp trước nên hệ thống dùng lại kết quả cũ.",
      ),
    );
  });

  it("does not send an incomplete submission", async () => {
    renderPanel();
    await input();
    await userEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent("Còn thiếu tệp: charging.cpp.");
    expect(submissions.submitForAssessment).not.toHaveBeenCalled();
  });

  it("explains why the server refused", async () => {
    vi.mocked(submissions.submitForAssessment).mockRejectedValue(
      axiosError(409, { statusCode: 409, code: "assessment_limit_reached", limit: 5 }),
    );
    renderPanel();
    await submitFile();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      API_ERROR_MESSAGES.assessment_limit_reached,
    );
    expect(toast.success).not.toHaveBeenCalled();
    // The files are still chosen, so the student can send them again.
    vi.mocked(submissions.submitForAssessment).mockResolvedValue(received);
    await userEvent.click(button());
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(submissions.submitForAssessment).toHaveBeenLastCalledWith("a1", [file]);
    // They are gone once received.
    await userEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent("Còn thiếu tệp: charging.cpp.");
  });

  it("shows the new required files when the lecturer changed them before the submission", async () => {
    vi.mocked(submissions.submitForAssessment).mockRejectedValue(
      axiosError(409, { statusCode: 409, code: "assessment_not_ready" }),
    );
    renderPanel();
    await input();
    vi.mocked(checkConfig.fetchCheckConfig).mockResolvedValue({
      ...config,
      submitFiles: ["station.cpp"],
    });
    await submitFile();
    expect(await screen.findByText("Tệp phải nộp: station.cpp")).toBeInTheDocument();
  });

  it("has no form while the assignment is not ready", async () => {
    vi.mocked(checkConfig.fetchCheckConfig).mockResolvedValue({ ...config, ready: false });
    renderPanel();
    expect(
      await screen.findByText("Giảng viên chưa mở nộp bài đánh giá cho bài tập lớn này."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Chọn tệp bài làm")).not.toBeInTheDocument();
  });
});

describe("AssessmentSubmitPanel: my submissions", () => {
  it("links only the released reports and marks the one that counts", async () => {
    vi.mocked(submissions.fetchMyAssessments).mockResolvedValue([
      item(received),
      item(released, { isLatest: false }),
    ]);
    renderPanel();
    const rows = within(
      await screen.findByRole("list", { name: "Bài đã nộp để đánh giá" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Đã nhận");
    expect(rows[0]).toHaveTextContent("Bài được tính");
    expect(within(rows[0]).queryByRole("link")).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("Đã công bố");
    expect(rows[1]).not.toHaveTextContent("Bài được tính");
    expect(within(rows[1]).getByRole("link", { name: /Xem báo cáo/ })).toHaveAttribute(
      "href",
      `/submission/${released.id}`,
    );
    expect(screen.queryByText(/Đang chấm/)).not.toBeInTheDocument();
  });

  it("does not say that the grading failed before the release", async () => {
    vi.mocked(submissions.fetchMyAssessments).mockResolvedValue([
      item(received, { status: "failed", errorCode: "internal_error" }),
    ]);
    renderPanel();
    expect(await screen.findByText("Đã nhận")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/internal_error|lỗi|thất bại/i);
  });

  it("says when nothing was submitted, and refreshes on demand", async () => {
    renderPanel();
    expect(
      await screen.findByText("Bạn chưa nộp bài nào ở chế độ đánh giá"),
    ).toBeInTheDocument();
    vi.mocked(submissions.fetchMyAssessments).mockResolvedValue([item(released)]);
    await userEvent.click(screen.getByRole("button", { name: "Làm mới" }));
    expect(await screen.findByText("Đã công bố")).toBeInTheDocument();
  });

  it("offers a retry when the list cannot be loaded", async () => {
    vi.mocked(submissions.fetchMyAssessments).mockRejectedValueOnce(new Error("SECRET"));
    renderPanel();
    expect(await screen.findByRole("alert")).not.toHaveTextContent("SECRET");
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(
      await screen.findByText("Bạn chưa nộp bài nào ở chế độ đánh giá"),
    ).toBeInTheDocument();
  });
});

describe("AssessmentSubmitPanel: an assignment that is no longer open", () => {
  beforeEach(() => {
    vi.mocked(checkConfig.fetchCheckConfig).mockRejectedValue(axiosError(404, {}));
    vi.mocked(submissions.fetchMyAssessments).mockRejectedValue(axiosError(404, {}));
    vi.mocked(submissions.fetchOwnAssessments).mockResolvedValue([own(released, "Trạm sạc xe")]);
  });

  it("leads to the reports of all assignments instead of the list it cannot read", async () => {
    renderPanel();
    expect(await screen.findByText("Trạm sạc xe")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Xem báo cáo/ })).toHaveAttribute(
      "href",
      `/submission/${released.id}`,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(submissions.fetchMyAssessments).not.toHaveBeenCalled();
    expect(checkConfig.fetchCheckConfig).toHaveBeenCalledTimes(1);
  });

  it("does so without the current consent", async () => {
    getConsent.mockResolvedValue(notAgreed);
    renderPanel();
    expect(await screen.findByText("Trạm sạc xe")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tôi đồng ý" })).not.toBeInTheDocument();
  });
});

describe("OwnAssessmentList", () => {
  it("names the assignment, shows the status of D54 and links only released reports", async () => {
    vi.mocked(submissions.fetchOwnAssessments).mockResolvedValue([
      { ...own(received, "Trạm sạc xe"), status: "failed", errorCode: "internal_error" },
      own(released, "Bãi giữ xe"),
    ]);
    renderPanel(<OwnAssessmentList />);
    const rows = within(
      await screen.findByRole("list", { name: "Bài đã nộp để đánh giá" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Trạm sạc xe");
    expect(rows[0]).toHaveTextContent("Đã nhận");
    expect(rows[0]).not.toHaveTextContent(/internal_error|lỗi|thất bại/i);
    expect(within(rows[0]).queryByRole("link")).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("Bãi giữ xe");
    expect(rows[1]).toHaveTextContent("Đã công bố");
    expect(within(rows[1]).getByRole("link", { name: /Xem báo cáo/ })).toHaveAttribute(
      "href",
      `/submission/${released.id}`,
    );
  });

  it("is read again after a submission", async () => {
    vi.mocked(submissions.submitForAssessment).mockResolvedValue(received);
    renderPanel(
      <>
        <AssessmentSubmitPanel assignmentId="a1" />
        <OwnAssessmentList />
      </>,
    );
    await input();
    await waitFor(() => expect(submissions.fetchOwnAssessments).toHaveBeenCalledTimes(1));
    vi.mocked(submissions.fetchOwnAssessments).mockResolvedValue([own(received, "Trạm sạc xe")]);
    await submitFile();
    expect(await screen.findByText("Trạm sạc xe")).toBeInTheDocument();
  });
});
