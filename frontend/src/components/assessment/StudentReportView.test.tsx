import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudentReport } from "@/interface/assessment.interface";
import type { SubmissionView } from "@/interface/submission.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import { submissionKeys } from "@/services/submission.keys";
import * as submissions from "@/services/submission.service";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";
import { StudentReportView } from "./StudentReportView";

vi.mock("@/services/submission.service");
afterEach(() => vi.resetAllMocks());

const view = readJsonFixture<SubmissionView>("submission-view-released.json");
if (!view.report) throw new Error("F-M5-6 has no report");
const report = view.report;
const [review, ...otherCriteria] = report.criteria;

function renderReport(
  over: Partial<StudentReport> = {},
  files: { name: string }[] = view.files,
  client = new QueryClient(),
) {
  return render(
    <QueryClientProvider client={client}>
      <StudentReportView
        submissionId={view.id}
        files={files}
        report={{ ...report, ...over }}
      />
    </QueryClientProvider>,
  );
}

describe("StudentReportView", () => {
  it("shows the outcomes, the criteria and the suggestions of F-M5-6, without a total", () => {
    const { container } = renderReport();
    const table = screen.getByRole("table", { name: "Chuẩn đầu ra" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(report.outcomes.length);
    report.outcomes.forEach((o, i) => {
      expect(rows[i]).toHaveTextContent(o.code);
      expect(rows[i]).toHaveTextContent(o.description);
      expect(rows[i]).toHaveTextContent("Đạt");
    });
    for (const c of report.criteria) {
      expect(screen.getByRole("heading", { name: c.title })).toBeInTheDocument();
    }
    expect(screen.getByText("Nhóm test ẩn: 3/4 test đạt")).toBeInTheDocument();
    expect(screen.getByText("Nhận xét mẫu của bộ chấm giả.")).toBeInTheDocument();
    expect(screen.getByText(report.suggestions[0])).toBeInTheDocument();
    expect(screen.getByText("Biên dịch")).toBeInTheDocument();
    expect(screen.queryByText("Quy định vi phạm")).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent(/tổng điểm|điểm tổng/i);
  });

  it("lists the outcomes of the assignment before those of the course", () => {
    const course = { ...report.outcomes[3], attainment: null, met: null };
    const assignment = { ...report.outcomes[0], attainment: 0.4, met: false };
    renderReport({ outcomes: [course, assignment] });
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent(/CĐR1.*40%.*Chưa đạt/);
    expect(rows[1]).toHaveTextContent(/L\.O\.1.*Chưa đủ bằng chứng/);
    expect(rows[1]).not.toHaveTextContent("0%");
  });

  it("says when a criterion has too little evidence and leaves out the comment", () => {
    renderReport({ criteria: [{ ...review, score: null, passed: null, comment: null }] });
    expect(screen.getByText("Chưa đủ bằng chứng")).toBeInTheDocument();
    expect(screen.queryByText("Nhận xét")).not.toBeInTheDocument();
  });

  it("explains every violation and hides an empty list of suggestions", () => {
    renderReport({
      compileOk: false,
      ruleViolations: [{ code: "analysis_timeout", file: "charging.cpp", line: null, detail: "" }],
      suggestions: [],
    });
    expect(screen.getByText("Quy định vi phạm")).toBeInTheDocument();
    expect(screen.getByText(/charging\.cpp: tệp quá phức tạp/)).toBeInTheDocument();
    expect(screen.getByText("Không thành công")).toBeInTheDocument();
    expect(screen.queryByText("Gợi ý cải tiến")).not.toBeInTheDocument();
  });

  it("reads the file only when asked and marks the cited lines", async () => {
    vi.mocked(submissions.fetchSubmissionFile).mockResolvedValue({
      name: "charging.cpp",
      content: "one\ntwo\nthree\n",
    });
    renderReport();
    expect(submissions.fetchSubmissionFile).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Xem code" }));
    const row = (await screen.findByText("three")).closest("tr");
    expect(row).toHaveAttribute("data-highlighted", "true");
    expect(screen.getByText("two").closest("tr")).not.toHaveAttribute("data-highlighted");
    expect(submissions.fetchSubmissionFile).toHaveBeenCalledExactlyOnceWith(view.id, 0);
    await userEvent.click(screen.getByRole("button", { name: "Ẩn code" }));
    expect(screen.queryByText("three")).not.toBeInTheDocument();
  });

  it("opens the second file for a citation in it", async () => {
    vi.mocked(submissions.fetchSubmissionFile).mockResolvedValue({ name: "b.cpp", content: "x\n" });
    renderReport(
      { criteria: [{ ...review, evidence: [{ kind: "code", file: "b.cpp", line: 1 }] }] },
      [{ name: "a.cpp" }, { name: "b.cpp" }],
    );
    await userEvent.click(screen.getByRole("button", { name: "Xem code" }));
    await screen.findByText("x");
    expect(submissions.fetchSubmissionFile).toHaveBeenCalledExactlyOnceWith(view.id, 1);
  });

  it("does not show the lecturer's copy of the file from the cache", async () => {
    const client = new QueryClient();
    client.setQueryData(submissionKeys.file("lecturer", view.id, 0), {
      name: "charging.cpp",
      content: "lecturer copy\n",
    });
    vi.mocked(submissions.fetchSubmissionFile).mockRejectedValue(axiosError(404, {}));
    renderReport({}, view.files, client);
    await userEvent.click(screen.getByRole("button", { name: "Xem code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Không tìm thấy");
    expect(screen.queryByText("lecturer copy")).not.toBeInTheDocument();
  });

  it.each([
    [413, { code: "file_too_large" }, API_ERROR_MESSAGES.file_too_large],
    [404, {}, "Không tìm thấy"],
  ])("keeps the report when the file answers %i", async (status, data, message) => {
    vi.mocked(submissions.fetchSubmissionFile).mockRejectedValue(axiosError(status, data));
    renderReport();
    await userEvent.click(screen.getByRole("button", { name: "Xem code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    for (const c of [review, ...otherCriteria]) {
      expect(screen.getByRole("heading", { name: c.title })).toBeInTheDocument();
    }
  });

  it("offers no code for a citation outside the submitted files", () => {
    renderReport({
      criteria: [{ ...review, evidence: [{ kind: "code", file: "other.cpp", line: 1 }] }],
    });
    expect(screen.getByText("other.cpp:1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Xem code" })).not.toBeInTheDocument();
  });

  it("warns next to the comments when the AI read only a part of the code", () => {
    renderReport({ aiCoverage: { linesSent: 341, linesTotal: 582 } });
    expect(
      screen.getByText(
        "AI chỉ đọc trọn 341/582 dòng code; phần còn lại bị che vì có thể chứa danh tính hoặc vượt giới hạn đầu vào. Nhận xét có thể thiếu.",
      ),
    ).toBeInTheDocument();
  });

  it("has no such warning when the AI read all of it", () => {
    renderReport();
    expect(screen.queryByText(/AI chỉ đọc/)).not.toBeInTheDocument();
  });

  it("shows comments and suggestions as plain text", () => {
    renderReport({
      criteria: [{ ...review, comment: "<b>x</b> **y**" }],
      suggestions: ["<img src=z>"],
    });
    expect(screen.getByText("<b>x</b> **y**")).toBeInTheDocument();
    expect(screen.getByText("<img src=z>")).toBeInTheDocument();
  });
});
