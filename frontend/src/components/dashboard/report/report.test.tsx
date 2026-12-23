import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReportsPage from "@/app/(dashboard)/dashboard/assignment/[id]/reports/page";
import type { QuestionReport, SectionStats } from "@/interface/lecturerLoop.interface";
import * as reports from "@/services/report.service";
import { formatRate } from "./format-rate";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));

const none: SectionStats = { questions: 0, escalations: 0, rated: 0, wrong: 0, wrongRate: null };

const report: QuestionReport = {
  assignmentId: "a1",
  generatedAt: "2026-12-11T08:00:00.000Z",
  totals: {
    questions: 42,
    escalations: 5,
    rated: 8,
    wrong: 2,
    wrongRate: 0.25,
    declinedCode: 6,
    answeredByFaq: 9,
    byStatus: {
      answered: 30,
      general: 1,
      not_in_spec: 4,
      declined_code: 6,
      out_of_scope: 1,
      low_confidence: 0,
    },
  },
  sections: [
    { key: "3.9", label: "3.9. Nhiệm vụ 9", ...none, questions: 11, rated: 3, wrong: 1, wrongRate: 1 / 3 },
    { key: "3.10", label: "3.10. Nhiệm vụ 10", ...none, questions: 7 },
  ],
  unsectioned: { ...none, questions: 24, escalations: 4 },
};

afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportsPage />
    </QueryClientProvider>,
  );
}

describe("formatRate", () => {
  it.each([
    [null, "—"],
    [0.25, "25%"],
    [1 / 3, "33%"],
    [0, "0%"],
  ])("%s → %s", (rate, text) => {
    expect(formatRate(rate)).toBe(text);
  });
});

describe("ReportsPage", () => {
  it("shows the totals of the assignment", async () => {
    const fetch = vi.spyOn(reports, "fetchQuestionReport").mockResolvedValue(report);
    renderPage();
    for (const [title, value] of [
      ["Câu hỏi", "42"],
      ["Câu chuyển giảng viên", "5"],
      ["Tỉ lệ bị đánh dấu sai", "25%"],
      ["Trả lời bằng FAQ", "9"],
      ["Yêu cầu xin code", "6"],
    ]) {
      const stat = (await screen.findAllByText(title))
        .map((el) => el.closest<HTMLElement>(".ant-statistic"))
        .find((el) => el !== null)!;
      expect(stat).toHaveTextContent(value);
    }
    expect(fetch).toHaveBeenCalledWith("a1");
  });

  it("keeps the section order of the server and ends with the unsectioned row", async () => {
    vi.spyOn(reports, "fetchQuestionReport").mockResolvedValue(report);
    renderPage();
    await screen.findByText("3.9. Nhiệm vụ 9");
    const cells = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell").map((c) => c.textContent));
    expect(cells).toEqual([
      ["3.9. Nhiệm vụ 9", "11", "0", "3", "1", "33%"],
      ["3.10. Nhiệm vụ 10", "7", "0", "0", "0", "—"],
      ["Không gắn mục", "24", "4", "0", "0", "—"],
    ]);
  });

  it("says when nobody asked anything", async () => {
    vi.spyOn(reports, "fetchQuestionReport").mockResolvedValue({
      ...report,
      totals: { ...report.totals, ...none },
      sections: [],
      unsectioned: none,
    });
    renderPage();
    expect(await screen.findByText("Chưa có câu hỏi nào cho bài này")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("explains a refusal and offers Thử lại", async () => {
    const fetch = vi.spyOn(reports, "fetchQuestionReport").mockRejectedValue(
      new AxiosError("SECRET", "ERR_BAD_REQUEST", undefined, undefined, {
        status: 403,
        statusText: "",
        data: { statusCode: 403, message: "Forbidden resource" },
        headers: {},
        config: { headers: new AxiosHeaders() },
      }),
    );
    renderPage();
    expect(await screen.findByText("Bạn không có quyền thực hiện thao tác này")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });
});
