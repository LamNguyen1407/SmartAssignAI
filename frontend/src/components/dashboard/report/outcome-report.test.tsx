import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReportsPage from "@/app/(dashboard)/dashboard/assignment/[id]/reports/page";
import type { BridgeReportView, OutcomeReportView } from "@/interface/report.interface";
import { ApiError, getErrorMessage } from "@/lib/api-error";
import * as reports from "@/services/report.service";
import { readJsonFixture } from "@/test/fixtures";
import { BridgeTable } from "./BridgeTable";
import { OutcomeReport } from "./OutcomeReport";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));

const outcomes = readJsonFixture<OutcomeReportView>("report-outcomes.json");
const bridge = readJsonFixture<BridgeReportView>("report-bridge.json");

const fetchQuestions = vi.spyOn(reports, "fetchQuestionReport");
const fetchOutcomes = vi.spyOn(reports, "fetchOutcomeReport");
const fetchBridge = vi.spyOn(reports, "fetchBridgeReport");

beforeEach(() => {
  fetchQuestions.mockReturnValue(new Promise(() => {}));
  fetchOutcomes.mockResolvedValue(outcomes);
  fetchBridge.mockResolvedValue(bridge);
});
afterEach(() => vi.clearAllMocks());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportsPage />
    </QueryClientProvider>,
  );
}

const openTab = (name: string) => userEvent.click(screen.getByRole("tab", { name }));
const statistic = (title: string) =>
  screen.getByText(title).closest<HTMLElement>(".ant-statistic")!;
const cellsOf = (row: HTMLElement) =>
  within(row).getAllByRole("cell").map((cell) => cell.textContent);
const rowWith = (text: string) => screen.getByText(text).closest<HTMLElement>("tr")!;

describe("ReportsPage tabs", () => {
  it("opens on the question tab", async () => {
    renderPage();
    expect(screen.getByRole("tab", { name: "Câu hỏi theo mục" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Thống kê câu hỏi theo mục")).toBeInTheDocument();
    await waitFor(() => expect(fetchQuestions).toHaveBeenCalledWith("a1"));
    expect(fetchOutcomes).not.toHaveBeenCalled();
    expect(fetchBridge).not.toHaveBeenCalled();
  });

  it("counts unreviewed work in both reports only when asked", async () => {
    renderPage();
    await openTab("Chuẩn đầu ra");
    await waitFor(() => expect(fetchOutcomes).toHaveBeenCalledExactlyOnceWith("a1", false));
    await userEvent.click(await screen.findByRole("switch", { name: "Tính cả bài chưa duyệt" }));
    await waitFor(() => expect(fetchOutcomes).toHaveBeenLastCalledWith("a1", true));
    await openTab("Nối hai giai đoạn");
    await waitFor(() => expect(fetchBridge).toHaveBeenCalledExactlyOnceWith("a1", true));
    expect(await screen.findByText("Không gắn được mục")).toBeInTheDocument();
  });

  it.each([
    ["Chuẩn đầu ra", fetchOutcomes],
    ["Nối hai giai đoạn", fetchBridge],
  ])("shows the API error instead of an empty table: %s", async (tab, fetch) => {
    const error = new ApiError(403);
    fetch.mockRejectedValue(error);
    renderPage();
    await openTab(tab);
    expect(await screen.findByText(getErrorMessage(error))).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });
});

describe("OutcomeReport", () => {
  it("shows the class by outcome and by criterion", () => {
    render(<OutcomeReport view={outcomes} />);
    expect(statistic("Số bài được tính")).toHaveTextContent("3");
    expect(statistic("Bài chờ duyệt")).toHaveTextContent("1");
    expect(cellsOf(rowWith("Cài đặt hàm xử lý dữ liệu theo đặc tả"))).toEqual([
      "CĐR1",
      "Cài đặt hàm xử lý dữ liệu theo đặc tả",
      "68%",
      "67%",
      "0",
      "0",
      "1",
      "1",
      "1",
    ]);
    expect(cellsOf(rowWith("Vận dụng kỹ thuật lập trình để giải bài toán"))).toEqual([
      "L.O.1",
      "Vận dụng kỹ thuật lập trình để giải bài toán",
      "59%",
      "33%",
    ]);
    // The mean is rounded down like the review page, the share of students is not.
    expect(cellsOf(rowWith("Tính tiền một phiên sạc đúng"))).toEqual([
      "C2",
      "Tính tiền một phiên sạc đúng",
      "50%",
      "66%",
      "33%",
      "Nhóm test: biên × 1",
    ]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("warns that unreviewed work is counted and says how many scores are missing", () => {
    render(
      <OutcomeReport
        view={{
          ...outcomes,
          basis: { ...outcomes.basis, includesDrafts: true },
          criteria: [{ ...outcomes.criteria[0], missingCount: 2, topIssues: [] }],
        }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("chưa duyệt");
    expect(screen.getByText("Thiếu điểm: 2")).toBeInTheDocument();
  });

  const withoutNumbers: OutcomeReportView = {
    ...outcomes,
    outcomes: [
      { ...outcomes.outcomes[0], meanAttainment: null, passRate: null, distribution: [0, 0, 0, 0, 0] },
    ],
    courseOutcomes: [{ ...outcomes.courseOutcomes[0], meanAttainment: null, passRate: null }],
    criteria: [{ ...outcomes.criteria[0], failRate: null, meanScore: null, topIssues: [] }],
  };

  it("renders dashes for empty classes", () => {
    const { container } = render(
      <OutcomeReport
        view={{ ...withoutNumbers, basis: { ...outcomes.basis, studentCount: 0 } }}
      />,
    );
    expect(screen.getByText("Chưa có bài nào được duyệt")).toBeInTheDocument();
    expect(statistic("Bài chờ duyệt")).toHaveTextContent("1");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent("NaN");
  });

  it("never prints a missing number as 0%", () => {
    const { container } = render(<OutcomeReport view={withoutNumbers} />);
    expect(cellsOf(rowWith("Vận dụng kỹ thuật lập trình để giải bài toán")).slice(2)).toEqual([
      "Chưa đủ bằng chứng",
      "—",
    ]);
    expect(cellsOf(rowWith("Tính tiền một phiên sạc đúng")).slice(3, 5)).toEqual([
      "Chưa đủ bằng chứng",
      "—",
    ]);
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent("NaN");
  });
});

describe("BridgeTable", () => {
  it("joins the questions and the criteria of a section", () => {
    render(<BridgeTable view={bridge} />);
    expect(cellsOf(rowWith("3.2"))).toEqual([
      "3.2",
      "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc",
      "3",
      "1",
      "50%",
      "C2: 33% không đạt",
    ]);
    expect(cellsOf(rowWith("Không gắn được mục")).slice(0, 5)).toEqual([
      "—",
      "Không gắn được mục",
      "1",
      "0",
      "—",
    ]);
    expect(statistic("Yêu cầu xin code")).toHaveTextContent("dưới 5 sinh viên");
  });

  it("shows a dash for a section without a title or a rate", () => {
    const [row] = bridge.rows;
    render(
      <BridgeTable
        view={{
          ...bridge,
          rows: [{ ...row, title: null, wrongFeedbackRate: null, criteria: [{ ...row.criteria[0], failRate: null }] }],
          codeRequestCount: 7,
        }}
      />,
    );
    expect(cellsOf(rowWith("3.2"))).toEqual(["3.2", "—", "3", "1", "—", "C2: —"]);
    expect(statistic("Yêu cầu xin code")).toHaveTextContent("7");
  });
});
