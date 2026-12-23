import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type {
  AssignmentStatus,
  AssignmentView,
  SpecVersionDetail,
  SpecVersionView,
} from "@/interface/assignment.interface";
import * as assignments from "@/services/assignment.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { readJsonFixture } from "@/test/fixtures";
import AssignmentDetailPage from "./page";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");
const LECTURER_OF_F8 = f8.lecturerIds[0];
const EMPTY = "Chưa có phiên bản đề nào. Tải tệp đề lên để bắt đầu.";

beforeEach(() => {
  vi.spyOn(assignments, "fetchAssignment").mockResolvedValue(f8);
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
}

// Write routes need AssignmentManageGuard: a lecturer of the assignment or an admin.
describe("AssignmentDetailPage permissions", () => {
  function expectManageControls() {
    expect(screen.getByRole("button", { name: "Mở cho sinh viên" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu trữ" })).toBeInTheDocument();
    expect(screen.getByText("Tải đề lên")).toBeInTheDocument();
    expect(screen.getByText("Các phiên bản đề")).toBeInTheDocument();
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
    "Bài tập đang không mở nên sinh viên chưa được báo về bản đề này. Sau khi mở bài tập, hãy xác nhận lại tóm tắt để gửi thông báo.";
  const v2: SpecVersionDetail = {
    ...readJsonFixture<SpecVersionDetail>("spec-version-detail.json"),
    version: 2,
    isCurrent: false,
  };
  const V1 = "665f00000000000000000099";

  // Serves an assignment whose confirmation of v2 changes what the next reads return.
  async function confirmV2(
    status: AssignmentStatus,
    currentSpecId: string | null,
    diffState: "ready" | "none" = "ready",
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
    const confirm = vi.spyOn(assignments, "confirmSpecVersion").mockImplementation(async () => {
      server.currentSpecId = v2.documentId;
      return { ...server };
    });
    vi.spyOn(assignments, "updateAssignment").mockImplementation(async (_, body) => {
      Object.assign(server, body);
      return { ...server };
    });
    renderAs(LECTURER_OF_F8, "lecture");
    await userEvent.click(await screen.findByRole("button", { name: "Xem trước" }));
    if (diffState === "ready") await screen.findByRole("textbox", { name: "Tóm tắt thay đổi" });
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Xác nhận phiên bản này" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(document.querySelector(".ant-drawer-open")).not.toBeInTheDocument(),
    );
  }

  it.each(["draft", "archived"] as const)(
    "says that students were not told while the assignment is %s, until it is opened",
    async (status) => {
      await confirmV2(status, V1);
      expect(await screen.findByText(HINT)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Mở cho sinh viên" }));
      await waitFor(() => expect(screen.queryByText(HINT)).not.toBeInTheDocument());
    },
  );

  it("says so when only the summary of the current version is confirmed again", async () => {
    await confirmV2("archived", v2.documentId);
    expect(await screen.findByText(HINT)).toBeInTheDocument();
  });

  it("says nothing when the assignment is open", async () => {
    await confirmV2("open", V1);
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  // Nobody is told about a first spec, so confirming it again would send nothing.
  it.each([
    ["is confirmed", null],
    ["is confirmed again", v2.documentId],
  ])("says nothing when the first spec of a draft %s", async (_, currentSpecId) => {
    await confirmV2("draft", currentSpecId, "none");
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });
});
