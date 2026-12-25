import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type {
  AssignmentStatus,
  AssignmentView,
  SpecVersionDetail,
  SpecVersionView,
} from "@/interface/assignment.interface";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import { ApiError, API_ERROR_MESSAGES } from "@/lib/api-error";
import { assignmentKeys } from "@/services/assignment.keys";
import * as assignments from "@/services/assignment.service";
import { checkConfigKeys } from "@/services/checkConfig.keys";
import * as checkConfig from "@/services/checkConfig.service";
import * as testGroups from "@/services/testGroup.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { readJsonFixture } from "@/test/fixtures";
import AssignmentDetailPage from "./page";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");
const f5 = readJsonFixture<CheckConfigView>("check-config-view.json");
const LECTURER_OF_F8 = f8.lecturerIds[0];
const EMPTY = "Chưa có phiên bản đề nào. Tải tệp đề lên để bắt đầu.";

beforeEach(() => {
  vi.spyOn(assignments, "fetchAssignment").mockResolvedValue(f8);
  vi.spyOn(checkConfig, "fetchCheckConfig").mockResolvedValue(f5);
  vi.spyOn(testGroups, "fetchTestGroups").mockResolvedValue([]);
  // SpecUpload reads the LLM consent.
  vi.spyOn(axiosClient, "get").mockResolvedValue({
    data: { consentedAt: "2026-12-11T00:00:00Z", version: 1 },
  } as never);
});
afterEach(() => vi.restoreAllMocks());

function renderAs(user: string, role: string) {
  useAuthStore.setState({ user, role });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AssignmentDetailPage />
    </QueryClientProvider>,
  );
  return client;
}

// Write routes need AssignmentManageGuard: a lecturer of the assignment or an admin.
describe("AssignmentDetailPage permissions", () => {
  function expectManageControls() {
    expect(screen.getByRole("button", { name: "Mở cho sinh viên" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu trữ" })).toBeInTheDocument();
    expect(screen.getByText("Tải đề lên")).toBeInTheDocument();
    expect(screen.getByText("Các phiên bản đề")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Bài nộp đánh giá" })).toBeInTheDocument();
  }

  it("gives a lecturer of the assignment the actions, the upload and the versions", async () => {
    const list = vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs(LECTURER_OF_F8, "lecture");
    expect(await screen.findByText(f8.title)).toBeInTheDocument();
    expectManageControls();
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith("a1");
  });

  it("gives an admin who is not a lecturer of the assignment the same controls", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs("665f00000000000000000999", "admin");
    expect(await screen.findByText(f8.title)).toBeInTheDocument();
    expectManageControls();
  });

  it("shows another lecturer a read-only view and does not ask for the versions", async () => {
    const list = vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs("665f00000000000000000999", "lecture");
    expect(await screen.findByText(f8.title)).toBeInTheDocument();
    expect(screen.getByText("Kỹ thuật lập trình")).toBeInTheDocument();
    expect(screen.getByText(/chỉ giảng viên phụ trách hoặc quản trị viên/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mở cho sinh viên" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lưu trữ" })).not.toBeInTheDocument();
    expect(screen.queryByText("Tải đề lên")).not.toBeInTheDocument();
    expect(screen.queryByText("Các phiên bản đề")).not.toBeInTheDocument();
    for (const name of ["Chuẩn đầu ra", "Tiêu chí", "Bài nộp đánh giá"]) {
      expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
    }
    expect(list).not.toHaveBeenCalled();
  });
});

describe("AssignmentDetailPage links (M3)", () => {
  const links = ["FAQ", "Thống kê câu hỏi"];

  it("leads a lecturer of the assignment to its FAQ and its statistics", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs(LECTURER_OF_F8, "lecture");
    await screen.findByText(f8.title);
    expect(links.map((name) => screen.getByRole("link", { name }).getAttribute("href"))).toEqual([
      "/dashboard/assignment/a1/faq",
      "/dashboard/assignment/a1/reports",
    ]);
  });

  it("does not show them to another lecturer", async () => {
    renderAs("665f00000000000000000999", "lecture");
    await screen.findByText(f8.title);
    for (const name of links) expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
  });
});

describe("AssignmentDetailPage when a refresh fails", () => {
  it("keeps the typed settings and the typed summary", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([
      readJsonFixture<SpecVersionDetail>("spec-version-detail.json"),
    ]);
    const detail = vi
      .spyOn(assignments, "fetchSpecVersion")
      .mockResolvedValue(readJsonFixture<SpecVersionDetail>("spec-version-detail.json"));
    vi.spyOn(assignments, "fetchSpecVersionDiff").mockResolvedValue({
      documentId: "d2",
      version: 2,
      previous: { documentId: "d1", version: 1 },
      state: "ready",
      sections: [],
      unchangedCount: 0,
      truncated: false,
      changeSummary: null,
    });
    const client = renderAs(LECTURER_OF_F8, "lecture");
    const command = await screen.findByLabelText("Lệnh biên dịch");
    fireEvent.change(command, { target: { value: "g++ -o mine charging.cpp" } });
    await userEvent.click(await screen.findByRole("button", { name: "Xem trước" }));
    const summary = await screen.findByRole("textbox", { name: "Tóm tắt thay đổi" });
    fireEvent.change(summary, { target: { value: "Tóm tắt đang viết" } });

    vi.mocked(assignments.fetchAssignment).mockRejectedValue(new Error("down"));
    detail.mockRejectedValue(new Error("down"));
    await act(async () => {
      await client.invalidateQueries({ queryKey: assignmentKeys.all });
      await new Promise((done) => setTimeout(done));
    });
    expect(screen.getByLabelText("Lệnh biên dịch")).toHaveValue("g++ -o mine charging.cpp");
    expect(screen.getByRole("textbox", { name: "Tóm tắt thay đổi" })).toHaveValue(
      "Tóm tắt đang viết",
    );
  });
});

describe("AssignmentDetailPage versions table", () => {
  it("shows the table as loading, not empty, until the first list arrives", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockReturnValue(
      new Promise<SpecVersionView[]>(() => {}),
    );
    renderAs(LECTURER_OF_F8, "lecture");
    expect(await screen.findByText("Các phiên bản đề")).toBeInTheDocument();
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });
});

describe("AssignmentDetailPage after a confirmation", () => {
  const HINT =
    "Bài tập đang không mở. Khi bài mở, sinh viên từng hỏi đáp về bài sẽ được báo về bản đề này, nếu nó khác bản dùng ở lần mở trước.";
  const SUMMARY_HINT = "Thông báo đã gửi trước đây không nhận tóm tắt mới.";
  const v2: SpecVersionDetail = {
    ...readJsonFixture<SpecVersionDetail>("spec-version-detail.json"),
    version: 2,
    isCurrent: false,
  };
  const V1 = "665f00000000000000000099";

  async function confirmFromDrawer(summary?: string) {
    await userEvent.click(await screen.findByRole("button", { name: "Xem trước" }));
    if (summary) {
      const box = await screen.findByRole("textbox", { name: "Tóm tắt thay đổi" });
      await userEvent.type(box, summary);
    }
    const sent = vi.mocked(assignments.confirmSpecVersion).mock.calls.length;
    await userEvent.click(await screen.findByRole("button", { name: "Xác nhận phiên bản này" }));
    await waitFor(() => expect(assignments.confirmSpecVersion).toHaveBeenCalledTimes(sent + 1));
    await waitFor(() =>
      expect(document.querySelector(".ant-drawer-open")).not.toBeInTheDocument(),
    );
  }

  // Serves an assignment whose confirmation of v2 changes what the next reads return.
  async function confirmV2(
    status: AssignmentStatus,
    currentSpecId: string | null,
    { diffState = "ready", summary }: { diffState?: "ready" | "none"; summary?: string } = {},
  ) {
    const server = { ...f8, status, currentSpecId };
    vi.mocked(assignments.fetchAssignment).mockImplementation(async () => ({ ...server }));
    const isCurrent = () => server.currentSpecId === v2.documentId;
    vi.spyOn(assignments, "fetchSpecVersions").mockImplementation(async () => [
      { ...v2, isCurrent: isCurrent() },
    ]);
    vi.spyOn(assignments, "fetchSpecVersion").mockImplementation(async () => ({
      ...v2,
      isCurrent: isCurrent(),
    }));
    vi.spyOn(assignments, "fetchSpecVersionDiff").mockResolvedValue({
      documentId: v2.documentId,
      version: 2,
      previous: diffState === "none" ? null : { documentId: V1, version: 1 },
      state: diffState,
      sections: [],
      unchangedCount: 0,
      truncated: false,
      changeSummary: null,
    });
    vi.spyOn(assignments, "confirmSpecVersion").mockImplementation(async () => {
      server.currentSpecId = v2.documentId;
      return { ...server };
    });
    vi.spyOn(assignments, "updateAssignment").mockImplementation(async (_, body) => {
      Object.assign(server, body);
      return { ...server };
    });
    renderAs(LECTURER_OF_F8, "lecture");
    await confirmFromDrawer(summary);
  }

  it.each(["draft", "archived"] as const)(
    "hint says students are told on reopening: %s",
    async (status) => {
      await confirmV2(status, V1);
      expect(await screen.findByText(HINT)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Mở cho sinh viên" }));
      await waitFor(() => expect(screen.queryByText(HINT)).not.toBeInTheDocument());
      // They were told by the opening, so closing it again must not bring the hint back.
      await userEvent.click(await screen.findByRole("button", { name: "Lưu trữ" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Lưu trữ" })).toBeDisabled());
      await screen.findByText("Đã lưu trữ");
      expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    },
  );

  it("no reopening hint when only the summary changes", async () => {
    await confirmV2("archived", v2.documentId, { summary: "Tóm tắt mới" });
    expect(await screen.findByText(SUMMARY_HINT)).toBeInTheDocument();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("says that sent notices keep no new summary on an open assignment too", async () => {
    await confirmV2("open", v2.documentId, { summary: "Tóm tắt mới" });
    expect(await screen.findByText(SUMMARY_HINT)).toBeInTheDocument();
  });

  it("says nothing when the current version is confirmed again without a summary", async () => {
    await confirmV2("archived", v2.documentId);
    expect(screen.queryByText(/^Bài tập đang không mở/)).not.toBeInTheDocument();
  });

  it.each([
    ["with a new summary", "Tóm tắt mới"],
    ["without a summary", undefined],
  ])("keeps the reopening hint when the version is confirmed again %s", async (_, summary) => {
    await confirmV2("archived", V1);
    await screen.findByText(HINT);
    await confirmFromDrawer(summary);
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.queryByText(SUMMARY_HINT)).not.toBeInTheDocument();
  });

  it("says nothing when the assignment is open", async () => {
    await confirmV2("open", V1);
    expect(screen.queryByText(/^Bài tập đang không mở/)).not.toBeInTheDocument();
  });

  // Nobody is told about a first spec, so confirming it again would send nothing.
  it.each([
    ["is confirmed", null],
    ["is confirmed again", v2.documentId],
  ])("says nothing when the first spec of a draft %s", async (_, currentSpecId) => {
    await confirmV2("draft", currentSpecId, { diffState: "none" });
    expect(screen.queryByText(/^Bài tập đang không mở/)).not.toBeInTheDocument();
  });
});

describe("AssignmentDetailPage self-check cards", () => {
  beforeEach(() => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
  });

  it("gives a lecturer of the assignment the three cards", async () => {
    renderAs(LECTURER_OF_F8, "lecture");
    expect(await screen.findByText("Tự kiểm tra")).toBeInTheDocument();
    expect(await screen.findByLabelText("Lệnh biên dịch")).toHaveValue(f5.compileCommand);
    expect(checkConfig.fetchCheckConfig).toHaveBeenCalledWith("a1");
    expect(screen.getByText("Bộ khởi đầu")).toBeInTheDocument();
    expect(screen.getByText("Nhóm test")).toBeInTheDocument();
    expect(testGroups.fetchTestGroups).toHaveBeenCalledWith("a1");
  });

  it("shows another lecturer no card and asks for nothing", async () => {
    renderAs("665f00000000000000000999", "lecture");
    expect(await screen.findByText(f8.title)).toBeInTheDocument();
    expect(screen.queryByText("Tự kiểm tra")).not.toBeInTheDocument();
    expect(screen.queryByText("Bộ khởi đầu")).not.toBeInTheDocument();
    expect(screen.queryByText("Nhóm test")).not.toBeInTheDocument();
    expect(checkConfig.fetchCheckConfig).not.toHaveBeenCalled();
    expect(testGroups.fetchTestGroups).not.toHaveBeenCalled();
  });

  it("explains a failed load and offers a retry", async () => {
    vi.mocked(checkConfig.fetchCheckConfig).mockRejectedValue(new ApiError(0, "network_error"));
    renderAs(LECTURER_OF_F8, "lecture");
    expect(await screen.findByText(API_ERROR_MESSAGES.network_error)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("keeps the form when a later refresh fails", async () => {
    const client = renderAs(LECTURER_OF_F8, "lecture");
    const input = await screen.findByLabelText("Lệnh biên dịch");
    vi.mocked(checkConfig.fetchCheckConfig).mockRejectedValue(new ApiError(0, "network_error"));
    await act(() => client.invalidateQueries({ queryKey: checkConfigKeys.detail("a1") }));
    expect(client.getQueryState(checkConfigKeys.detail("a1"))?.status).toBe("error");
    expect(input).toBeInTheDocument();
  });
});

// Another lecturer or an admin saved the configuration while this page was open.
describe("AssignmentDetailPage configuration changed elsewhere", () => {
  const NOTICE = /Cấu hình đã được thay đổi ở nơi khác/;
  const newer: CheckConfigView = {
    ...f5,
    compileCommand: "g++ -std=c++20 -o app main.cpp parking.cpp",
    submitFiles: ["parking.cpp"],
  };
  const command = () => screen.getByLabelText("Lệnh biên dịch");
  const saveButton = () => screen.getByRole("button", { name: "Lưu" });

  beforeEach(() => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
  });

  let pageClient: QueryClient;
  async function openThenRefetch(edit: string, next: CheckConfigView) {
    const update = vi
      .spyOn(checkConfig, "updateCheckConfig")
      .mockImplementation(async (_id, body) => {
        const saved = { ...next, ...body };
        vi.mocked(checkConfig.fetchCheckConfig).mockResolvedValue(saved);
        return saved;
      });
    const client = renderAs(LECTURER_OF_F8, "lecture");
    pageClient = client;
    await screen.findByLabelText("Lệnh biên dịch");
    if (edit) await userEvent.type(command(), edit);
    vi.mocked(checkConfig.fetchCheckConfig).mockResolvedValue(next);
    await act(async () => {
      await client.invalidateQueries({ queryKey: checkConfigKeys.detail("a1") });
      // TanStack Query tells the page on the next timer.
      await new Promise((r) => setTimeout(r, 0));
    });
    return update;
  }

  it("refills an untouched form and saves the newer block", async () => {
    const update = await openThenRefetch("", newer);
    await waitFor(() => expect(command()).toHaveValue(newer.compileCommand));
    expect(screen.getByText("parking.cpp")).toBeInTheDocument();
    expect(screen.queryByText("charging.cpp")).not.toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    await userEvent.click(saveButton());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][1]).toMatchObject({
      compileCommand: newer.compileCommand,
      submitFiles: ["parking.cpp"],
    });
  });

  it("keeps unsaved edits, says so and does not save until the lecturer chooses", async () => {
    const update = await openThenRefetch(" -lm", newer);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(command()).toHaveValue(`${f5.compileCommand} -lm`);
    expect(saveButton()).toBeDisabled();
    await userEvent.type(command(), "{Enter}");
    expect(update).not.toHaveBeenCalled();
  });

  it("loads the newer block on “Nạp lại”", async () => {
    await openThenRefetch(" -lm", newer);
    await userEvent.click(await screen.findByRole("button", { name: "Nạp lại" }));
    expect(command()).toHaveValue(newer.compileCommand);
    expect(screen.getByText("parking.cpp")).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it("saves the lecturer's version once they keep it", async () => {
    const update = await openThenRefetch(" -lm", newer);
    await userEvent.click(await screen.findByRole("button", { name: "Giữ bản của tôi" }));
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(command()).toHaveValue(`${f5.compileCommand} -lm`);
    await userEvent.click(saveButton());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][1]).toMatchObject({
      compileCommand: `${f5.compileCommand} -lm`,
      submitFiles: ["charging.cpp"],
    });
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(command()).toHaveValue(`${f5.compileCommand} -lm`);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("does not disturb the edits when only the starter kit changed", async () => {
    await openThenRefetch(" -lm", { ...f5, starter: null });
    expect(await screen.findByText("Chưa có bộ khởi đầu.")).toBeInTheDocument();
    expect(command()).toHaveValue(`${f5.compileCommand} -lm`);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it("does not call the lecturer's own save a change made elsewhere", async () => {
    // The PUT was applied but its answer was lost; the refetch brings what is typed.
    await openThenRefetch(" -lm", { ...f5, compileCommand: `${f5.compileCommand} -lm` });
    expect(command()).toHaveValue(`${f5.compileCommand} -lm`);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
    // It is the new base: a later change from someone else refills the form.
    vi.mocked(checkConfig.fetchCheckConfig).mockResolvedValue(newer);
    await act(() => pageClient.invalidateQueries({ queryKey: checkConfigKeys.detail("a1") }));
    await waitFor(() => expect(command()).toHaveValue(newer.compileCommand));
  });

  it("does not save while the configuration is being loaded again, and says so", async () => {
    const update = vi.spyOn(checkConfig, "updateCheckConfig").mockResolvedValue(f5);
    const client = renderAs(LECTURER_OF_F8, "lecture");
    await screen.findByLabelText("Lệnh biên dịch");
    let answer: (v: CheckConfigView) => void = () => {};
    vi.mocked(checkConfig.fetchCheckConfig).mockReturnValue(
      new Promise((r) => {
        answer = r;
      }),
    );
    act(() => void client.invalidateQueries({ queryKey: checkConfigKeys.detail("a1") }));
    expect(await screen.findByText("Đang tải cấu hình mới nhất…")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    await userEvent.type(command(), "{Enter}");
    expect(update).not.toHaveBeenCalled();
    await act(async () => answer(f5));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(screen.queryByText("Đang tải cấu hình mới nhất…")).not.toBeInTheDocument();
  });

  it("still shows a starter kit uploaded while a save was pending", async () => {
    let answerPut: (v: CheckConfigView) => void = () => {};
    vi.spyOn(checkConfig, "updateCheckConfig").mockReturnValue(
      new Promise((r) => {
        answerPut = r;
      }),
    );
    const client = renderAs(LECTURER_OF_F8, "lecture");
    await screen.findByLabelText("Lệnh biên dịch");
    await userEvent.click(saveButton());
    // The refresh after the upload is still running when the save is answered.
    vi.mocked(checkConfig.fetchCheckConfig).mockReturnValueOnce(new Promise(() => {}));
    act(() => void client.invalidateQueries({ queryKey: checkConfigKeys.detail("a1") }));
    const second = { ...f5, starter: { ...f5.starter!, filename: "second.zip", version: 2 } };
    vi.mocked(checkConfig.fetchCheckConfig).mockResolvedValue(second);
    await act(async () => answerPut(f5));
    expect(await screen.findByText("second.zip")).toBeInTheDocument();
  });
});

describe("AssignmentDetailPage title", () => {
  // jsdom has no layout; antd cuts a title that may not wrap.
  it("lets a long title wrap", async () => {
    vi.spyOn(assignments, "fetchSpecVersions").mockResolvedValue([]);
    renderAs(LECTURER_OF_F8, "lecture");
    const title = await screen.findByText(f8.title);
    expect(title.closest(".ant-card-head-title")).toHaveClass("!whitespace-normal");
  });
});
