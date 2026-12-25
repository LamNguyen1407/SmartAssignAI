import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReportsPage from "@/app/(dashboard)/dashboard/assignment/[id]/reports/page";
import type {
  BridgeReportView,
  ImprovementDraftView,
  OutcomeReportView,
} from "@/interface/report.interface";
import { LLM_CONSENT_VI } from "@/const/llmConsent";
import { API_ERROR_MESSAGES, ApiError, getErrorMessage } from "@/lib/api-error";
import { reportKeys } from "@/services/report.keys";
import * as consent from "@/services/consent.service";
import * as reports from "@/services/report.service";
import { readJsonFixture } from "@/test/fixtures";
import { BridgeTable } from "./BridgeTable";
import { OutcomeReport } from "./OutcomeReport";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));

const outcomes = readJsonFixture<OutcomeReportView>("report-outcomes.json");
const bridge = readJsonFixture<BridgeReportView>("report-bridge.json");

const draft = readJsonFixture<ImprovementDraftView>("improvement-draft.json");

const fetchQuestions = vi.spyOn(reports, "fetchQuestionReport");
const fetchOutcomes = vi.spyOn(reports, "fetchOutcomeReport");
const fetchBridge = vi.spyOn(reports, "fetchBridgeReport");
const fetchDrafts = vi.spyOn(reports, "fetchDrafts");
const createDraft = vi.spyOn(reports, "createDraft");
const updateDraft = vi.spyOn(reports, "updateDraft");
const toastError = vi.spyOn(toast, "error");
const toastSuccess = vi.spyOn(toast, "success");

beforeEach(() => {
  fetchQuestions.mockReturnValue(new Promise(() => {}));
  fetchOutcomes.mockResolvedValue(outcomes);
  fetchBridge.mockResolvedValue(bridge);
  fetchDrafts.mockResolvedValue([draft]);
  createDraft.mockRejectedValue(new Error("not expected"));
  updateDraft.mockRejectedValue(new Error("not expected"));
  toastError.mockReturnValue("t");
  toastSuccess.mockReturnValue("t");
});
afterEach(() => vi.clearAllMocks());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReportsPage />
    </QueryClientProvider>,
  );
  return client;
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
    expect(fetchDrafts).not.toHaveBeenCalled();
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
    const tab = screen.getByRole("tabpanel", { name: "Nối hai giai đoạn" });
    expect(within(tab).getByRole("alert")).toHaveTextContent("chưa duyệt");
  });

  it.each([
    ["Chuẩn đầu ra", fetchOutcomes],
    ["Nối hai giai đoạn", fetchBridge],
  ])("shows the API error instead of an empty table: %s", async (tab, fetch) => {
    const error = new ApiError(503);
    fetch.mockRejectedValue(error);
    renderPage();
    await openTab(tab);
    expect(await screen.findByText(getErrorMessage(error))).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });

  it("does not offer to ask again for a report that the account may not see", async () => {
    const error = new ApiError(403);
    fetchOutcomes.mockRejectedValue(error);
    renderPage();
    await openTab("Chuẩn đầu ra");
    expect(await screen.findByText(getErrorMessage(error))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thử lại" })).not.toBeInTheDocument();
  });
});

describe("OutcomeReport", () => {
  it("shows the class by outcome and by criterion", () => {
    render(<OutcomeReport view={outcomes} />);
    expect(statistic("Số sinh viên được tính")).toHaveTextContent("3");
    expect(statistic("Bài chờ duyệt")).toHaveTextContent("1");
    expect(cellsOf(rowWith("Cài đặt hàm xử lý dữ liệu theo đặc tả"))).toEqual([
      "CĐR1",
      "Cài đặt hàm xử lý dữ liệu theo đặc tả",
      "3",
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
      "3",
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

  it("says how many submissions each outcome comes from", () => {
    render(
      <OutcomeReport
        view={{
          ...outcomes,
          basis: { ...outcomes.basis, studentCount: 30 },
          outcomes: [{ ...outcomes.outcomes[0], submissionCount: 2 }],
          courseOutcomes: [{ ...outcomes.courseOutcomes[0], submissionCount: 4 }],
        }}
      />,
    );
    expect(screen.getAllByRole("columnheader", { name: "Số bài" })).toHaveLength(2);
    expect(cellsOf(rowWith("Cài đặt hàm xử lý dữ liệu theo đặc tả"))[2]).toBe("2");
    expect(cellsOf(rowWith("Vận dụng kỹ thuật lập trình để giải bài toán"))[2]).toBe("4");
  });

  it("says that results use the threshold of the time of grading", () => {
    render(<OutcomeReport view={outcomes} />);
    expect(screen.getByRole("columnheader", { name: "Ngưỡng hiện tại" })).toBeInTheDocument();
    expect(screen.getByText(/theo ngưỡng đã lưu lúc chấm/)).toBeInTheDocument();
  });

  // 2/3 is 66% as an attainment and 67% as a share of students.
  it("rounds every attainment down", () => {
    const mean = 0.666667;
    render(
      <OutcomeReport
        view={{
          ...outcomes,
          outcomes: [{ ...outcomes.outcomes[0], meanAttainment: mean }],
          courseOutcomes: [{ ...outcomes.courseOutcomes[0], meanAttainment: mean }],
          criteria: [{ ...outcomes.criteria[0], threshold: mean }],
        }}
      />,
    );
    expect(cellsOf(rowWith("Cài đặt hàm xử lý dữ liệu theo đặc tả"))[3]).toBe("66%");
    expect(cellsOf(rowWith("Vận dụng kỹ thuật lập trình để giải bài toán"))[3]).toBe("66%");
    expect(cellsOf(rowWith("Tính tiền một phiên sạc đúng"))[2]).toBe("66%");
  });

  it("names the rest and the empty class rightly when unreviewed work is counted", () => {
    const basis = { ...outcomes.basis, includesDrafts: true, studentCount: 0 };
    render(<OutcomeReport view={{ ...outcomes, basis }} />);
    expect(statistic("Bài chưa chấm xong")).toHaveTextContent("1");
    expect(screen.queryByText("Bài chờ duyệt")).not.toBeInTheDocument();
    expect(screen.getByText("Chưa có bài nào được chấm xong")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("wraps a long unbroken group name", () => {
    render(<OutcomeReport view={outcomes} />);
    expect(screen.getByText(/Nhóm test: biên/).closest(".ant-tag")).toHaveClass("wrap-anywhere");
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
    expect(cellsOf(rowWith("Vận dụng kỹ thuật lập trình để giải bài toán")).slice(3)).toEqual([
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

describe("improvement drafts", () => {
  const AI_LABEL = "Nháp do AI tạo — giảng viên kiểm tra trước khi dùng";
  const EDITED_LABEL = "AI tạo, giảng viên đã sửa";
  const TOO_FEW = "Ít hơn 5 bài: số liệu có thể chỉ ra từng sinh viên";
  const createButton = () => screen.findByRole("button", { name: "Tạo nháp gợi ý" });
  const saveButton = () => screen.getByRole("button", { name: "Lưu bản sửa" });
  const editor = () => screen.findByRole("textbox", { name: "Bản sửa của giảng viên" });
  const shownTexts = () => [...document.querySelectorAll("pre")].map((pre) => pre.textContent);

  async function openDrafts(studentCount: number) {
    fetchOutcomes.mockResolvedValue({ ...outcomes, basis: { ...outcomes.basis, studentCount } });
    const client = renderPage();
    await openTab("Nháp gợi ý");
    return () =>
      act(async () => {
        await client.refetchQueries({ queryKey: reportKeys.drafts("a1") });
        await new Promise((resolve) => setTimeout(resolve)); // the page is told a moment later
      });
  }

  it("labels the AI text and says where it came from", async () => {
    await openDrafts(5);
    expect(await screen.findByText(AI_LABEL)).toBeInTheDocument();
    expect(fetchDrafts).toHaveBeenCalledWith("a1");
    expect(shownTexts()).toEqual([draft.aiText]);
    expect(shownTexts()[0]).toContain("Mục 3.2");
    expect(screen.getByText(/fake-answer/)).toHaveTextContent("m6-draft-v1");
    expect(screen.queryByRole("button", { name: "Xem bản AI gốc" })).not.toBeInTheDocument();
  });

  it("renders draft text as plain text", async () => {
    const aiText = "Trước <script>alert(1)</script> sau";
    fetchDrafts.mockResolvedValue([{ ...draft, aiText }]);
    await openDrafts(5);
    expect(await screen.findByText(aiText, { selector: "pre" })).toBeInTheDocument();
    expect(document.body.querySelector("script")).toBeNull();
  });

  it("a class of four cannot create a draft", async () => {
    await openDrafts(4);
    expect(await screen.findByText(TOO_FEW)).toBeInTheDocument();
    expect(await screen.findByText(AI_LABEL)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tạo nháp gợi ý" })).not.toBeInTheDocument();
    expect(fetchOutcomes).toHaveBeenCalledWith("a1", false);
  });

  it("a class of five can", async () => {
    await openDrafts(5);
    expect(await createButton()).toBeEnabled();
    expect(await screen.findByText(AI_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(TOO_FEW)).not.toBeInTheDocument();
  });

  it("opens the draft it created", async () => {
    const created = { ...draft, id: "665f00000000000000000612", aiText: "Nháp thứ hai" };
    createDraft.mockImplementation(async () => {
      fetchDrafts.mockResolvedValue([created, draft]);
      return created;
    });
    await openDrafts(5);
    await userEvent.click(await createButton());
    await screen.findByText("Nháp thứ hai", { selector: "pre" });
    expect(createDraft).toHaveBeenCalledExactlyOnceWith("a1");
    expect(screen.getAllByText(AI_LABEL)).toHaveLength(2);
    expect(toastSuccess).toHaveBeenCalledTimes(1);
  });

  it("explains why the server made no draft", async () => {
    createDraft.mockRejectedValue(new ApiError(409, "bridge_empty"));
    await openDrafts(5);
    await userEvent.click(await createButton());
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledExactlyOnceWith(API_ERROR_MESSAGES.bridge_empty),
    );
    expect(await createButton()).toBeEnabled();
  });

  it("asks for the consent that the server misses, then offers the button again", async () => {
    createDraft.mockRejectedValue(new ApiError(409, "llm_consent_required"));
    const give = vi
      .spyOn(consent, "giveLlmConsent")
      .mockResolvedValue({ consentedAt: "2026-12-25T00:00:00.000Z", version: LLM_CONSENT_VI.version });
    await openDrafts(5);
    await userEvent.click(await createButton());
    expect(await screen.findByText(LLM_CONSENT_VI.title)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tạo nháp gợi ý" })).not.toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: LLM_CONSENT_VI.accept }));
    expect(await createButton()).toBeEnabled();
    expect(give).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(LLM_CONSENT_VI.title)).not.toBeInTheDocument();
    expect(createDraft).toHaveBeenCalledTimes(1); // the lecturer asks again
  });

  it("saves the text of the lecturer next to the AI text", async () => {
    updateDraft.mockImplementation(async (_, __, editedText) => {
      const edited: ImprovementDraftView = { ...draft, status: "edited", editedText };
      fetchDrafts.mockResolvedValue([edited]);
      return edited;
    });
    await openDrafts(5);
    const box = await editor();
    expect(box).toHaveValue(draft.aiText);
    expect(saveButton()).toBeDisabled(); // nothing changed yet
    await userEvent.clear(box);
    await userEvent.type(box, "   ");
    expect(saveButton()).toBeDisabled();
    await userEvent.type(box, "Bản của tôi");
    await userEvent.click(saveButton());

    expect(await screen.findByText(EDITED_LABEL)).toBeInTheDocument();
    expect(updateDraft).toHaveBeenCalledExactlyOnceWith("a1", draft.id, "Bản của tôi");
    expect(shownTexts()).toEqual(["Bản của tôi"]);
    await userEvent.click(screen.getByRole("button", { name: "Xem bản AI gốc" }));
    expect(shownTexts()).toEqual(["Bản của tôi", draft.aiText]);
  });

  it("keeps the typed text when saving fails", async () => {
    updateDraft.mockRejectedValue(new ApiError(404));
    await openDrafts(5);
    await userEvent.type(await editor(), " thêm");
    await userEvent.click(saveButton());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Không tìm thấy"));
    expect(await editor()).toHaveValue(`${draft.aiText} thêm`);
  });

  it("keeps the typed text when the list cannot be read again", async () => {
    const refetch = await openDrafts(5);
    await userEvent.type(await editor(), " thêm");
    fetchDrafts.mockRejectedValue(new ApiError(503));
    await refetch();
    expect(await editor()).toHaveValue(`${draft.aiText} thêm`);
  });

  // The server may have stored it: without the new list the next click pays for a second one.
  it("shows the draft whose answer was lost, before another one can be asked for", async () => {
    let answerList = (_: ImprovementDraftView[]) => {};
    createDraft.mockImplementation(async () => {
      fetchDrafts.mockReturnValue(new Promise((resolve) => (answerList = resolve)));
      throw new AxiosError("offline", "ERR_NETWORK");
    });
    await openDrafts(5);
    await userEvent.click(await createButton());
    await waitFor(() => expect(fetchDrafts).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: /Tạo nháp gợi ý/ })).toBeDisabled();
    const stored = { ...draft, id: "665f00000000000000000612", aiText: "Nháp bị lạc" };
    await act(async () => answerList([stored, draft]));
    expect(await screen.findByText("Nháp bị lạc", { selector: "pre" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Tạo nháp gợi ý/ })).toBeEnabled(),
    );
  });

  describe("when a colleague saved another edit meanwhile", () => {
    const theirs: ImprovementDraftView = { ...draft, status: "edited", editedText: "Bản đồng nghiệp" };

    it("shows it in an untouched box, with nothing to save", async () => {
      const refetch = await openDrafts(5);
      await editor();
      fetchDrafts.mockResolvedValue([theirs]);
      await refetch();
      await waitFor(async () => expect(await editor()).toHaveValue("Bản đồng nghiệp"));
      expect(saveButton()).toBeDisabled();
    });

    it("does not save over it with one click, even before the list is read again", async () => {
      await openDrafts(5);
      await userEvent.type(await editor(), " thêm");
      fetchDrafts.mockResolvedValue([theirs]);
      updateDraft.mockImplementation(async (_, __, editedText) => ({ ...theirs, editedText }));
      await userEvent.click(saveButton());
      expect(await screen.findByText(/Bản nháp đã được sửa ở nơi khác/)).toBeInTheDocument();
      expect(updateDraft).not.toHaveBeenCalled();
      expect(toastSuccess).not.toHaveBeenCalled();
      expect(await editor()).toHaveValue(`${draft.aiText} thêm`);
      expect(saveButton()).toBeDisabled();

      await userEvent.click(screen.getByRole("button", { name: "Giữ bản của tôi" }));
      await userEvent.click(saveButton());
      await waitFor(() =>
        expect(updateDraft).toHaveBeenCalledExactlyOnceWith("a1", draft.id, `${draft.aiText} thêm`),
      );
    });

    it("can be taken over with Nạp lại", async () => {
      const refetch = await openDrafts(5);
      await userEvent.type(await editor(), " thêm");
      fetchDrafts.mockResolvedValue([theirs]);
      await refetch();
      await userEvent.click(await screen.findByRole("button", { name: "Nạp lại" }));
      expect(await editor()).toHaveValue("Bản đồng nghiệp");
      expect(screen.queryByText(/đã được sửa ở nơi khác/)).not.toBeInTheDocument();
    });
  });

  it("says when there is no draft", async () => {
    fetchDrafts.mockResolvedValue([]);
    await openDrafts(5);
    expect(await screen.findByText("Chưa có nháp nào")).toBeInTheDocument();
  });

  it("shows the error of the list instead of an empty one", async () => {
    fetchDrafts.mockRejectedValue(new ApiError(403));
    await openDrafts(5);
    expect(await screen.findByText(getErrorMessage(new ApiError(403)))).toBeInTheDocument();
    expect(screen.queryByText("Chưa có nháp nào")).not.toBeInTheDocument();
  });
});
