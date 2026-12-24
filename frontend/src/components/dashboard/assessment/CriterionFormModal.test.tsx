import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider } from "antd";
import { toast } from "react-toastify";
import Swal from "sweetalert2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CriteriaPage from "@/app/(dashboard)/dashboard/assignment/[id]/criteria/page";
import type { CriterionView } from "@/interface/criterion.interface";
import type { TestGroupView } from "@/interface/testGroup.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import * as criteria from "@/services/criterion.service";
import * as outcomes from "@/services/outcome.service";
import * as testGroups from "@/services/testGroup.service";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));
vi.mock("@/services/criterion.service");
vi.mock("@/services/outcome.service");
vi.mock("@/services/testGroup.service");
vi.mock("@/services/assignment.service");

const [group] = readJsonFixture<TestGroupView[]>("test-groups.json");
const r1: CriterionView = {
  id: "k1",
  assignmentId: "a1",
  revision: 2,
  code: "R1",
  title: "Phân rã hàm",
  description: "",
  evidence: "review",
  levels: ["Mức A", "Mức B", "Mức C", "Mức D"],
  outcomeCodes: ["CĐR1"],
  config: {},
  specSections: ["3.2"],
  weight: 2,
  threshold: 0.5,
  createdAt: "2026-12-24T08:00:00.000Z",
  updatedAt: "2026-12-24T08:00:00.000Z",
};

beforeEach(() => {
  vi.mocked(criteria.fetchCriteria).mockResolvedValue([r1]);
  vi.mocked(testGroups.fetchTestGroups).mockResolvedValue([{ ...group, visibility: "hidden" }]);
  vi.mocked(outcomes.fetchAssignmentOutcomes).mockResolvedValue({
    assignmentId: "a1",
    outcomes: [{ code: "CĐR1", description: "Phân rã", courseOutcomeCodes: [] }],
    outcomeThreshold: 0.6,
    revision: 1,
    suggestedOutcomes: [],
  });
  vi.spyOn(toast, "error").mockReturnValue("t");
});
afterEach(() => {
  Swal.close();
  // jsdom ends no animation, so a closing dialog would stay for the next test.
  const closing = Swal.getPopup();
  if (closing) fireEvent.animationEnd(closing);
  vi.resetAllMocks();
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <CriteriaPage />
      </ConfigProvider>
    </QueryClientProvider>,
  );
}

async function openEdit() {
  await userEvent.click(await screen.findByRole("button", { name: "Sửa" }));
  return screen.findByRole("dialog");
}

async function pick(dialog: HTMLElement, label: string, option: string) {
  fireEvent.mouseDown(within(dialog).getByLabelText(label));
  fireEvent.click(await screen.findByTitle(option));
}

describe("criteria page", () => {
  it("lists the criteria", async () => {
    renderPage();
    const row = (await screen.findByText("R1")).closest("tr") as HTMLElement;
    for (const text of ["Phân rã hàm", "Đọc code", "CĐR1", "3.2", "50%"]) {
      expect(within(row).getByText(text)).toBeInTheDocument();
    }
  });

  it("edits with the revision it was opened with and without the code", async () => {
    vi.mocked(criteria.updateCriterion).mockResolvedValue({ ...r1, revision: 3 });
    renderPage();
    const dialog = await openEdit();
    expect(within(dialog).getByLabelText("Mã")).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Tên"), " rõ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(criteria.updateCriterion).toHaveBeenCalledTimes(1));
    const [id, body] = vi.mocked(criteria.updateCriterion).mock.calls[0];
    expect(id).toBe("k1");
    expect(body).toMatchObject({ title: "Phân rã hàm rõ", revision: 2, config: {}, weight: 2 });
    expect(body).not.toHaveProperty("code");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("saves a weight and a threshold typed with a decimal comma", async () => {
    vi.mocked(criteria.updateCriterion).mockResolvedValue({ ...r1, revision: 3 });
    renderPage();
    const dialog = await openEdit();
    for (const [label, typed] of [
      ["Trọng số", "1,5"],
      ["Ngưỡng đạt (0–1)", "0,6"],
    ]) {
      const field = within(dialog).getByLabelText(label);
      await userEvent.clear(field);
      await userEvent.type(field, typed);
    }
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(criteria.updateCriterion).toHaveBeenCalledTimes(1));
    expect(vi.mocked(criteria.updateCriterion).mock.calls[0][1]).toMatchObject({
      weight: 1.5,
      threshold: 0.6,
    });
  });

  it.each([
    ["12,0", 12],
    ["12.0", 12],
    ["1,5", 2],
  ])("reads the complexity limit typed as %s as %d", async (typed, max) => {
    vi.mocked(criteria.fetchCriteria).mockResolvedValue([
      {
        ...r1,
        evidence: "static",
        levels: [],
        config: { rules: [{ kind: "max_cyclomatic", max: 10 }] },
      },
    ]);
    vi.mocked(criteria.updateCriterion).mockResolvedValue({ ...r1, revision: 3 });
    renderPage();
    const dialog = await openEdit();
    const field = within(dialog).getByLabelText("Giới hạn độ phức tạp");
    await userEvent.clear(field);
    await userEvent.type(field, typed);
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(criteria.updateCriterion).toHaveBeenCalledTimes(1));
    expect(vi.mocked(criteria.updateCriterion).mock.calls[0][1].config).toEqual({
      rules: [{ kind: "max_cyclomatic", max }],
    });
  });

  // Percentages are shown without decimals, so a third one could not be told from the value.
  it.each(["0,624", "0.624"])("keeps two decimals of the threshold typed as %s", async (typed) => {
    vi.mocked(criteria.updateCriterion).mockResolvedValue({ ...r1, revision: 3 });
    renderPage();
    const dialog = await openEdit();
    const field = within(dialog).getByLabelText("Ngưỡng đạt (0–1)");
    await userEvent.clear(field);
    await userEvent.type(field, typed);
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(criteria.updateCriterion).toHaveBeenCalledTimes(1));
    expect(vi.mocked(criteria.updateCriterion).mock.calls[0][1].threshold).toBe(0.62);
  });

  it("keeps the typed text on a conflict until the new version is asked for", async () => {
    vi.mocked(criteria.updateCriterion).mockRejectedValue(
      axiosError(409, { statusCode: 409, code: "edit_conflict", message: "RAW" }),
    );
    renderPage();
    const dialog = await openEdit();
    await userEvent.type(within(dialog).getByLabelText("Tên"), " đang gõ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    expect(await within(dialog).findByText(API_ERROR_MESSAGES.edit_conflict)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Tên")).toHaveValue("Phân rã hàm đang gõ");

    vi.mocked(criteria.fetchCriteria).mockResolvedValue([
      { ...r1, title: "Tên của người khác", revision: 7 },
    ]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Tải bản mới" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Tên")).toHaveValue("Tên của người khác"),
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(criteria.updateCriterion).toHaveBeenCalledTimes(2));
    expect(vi.mocked(criteria.updateCriterion).mock.calls[1][1].revision).toBe(7);
  });

  it("creates a tests criterion from a hidden group after showing what is missing", async () => {
    vi.mocked(criteria.createCriterion).mockResolvedValue(r1);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Thêm tiêu chí" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    expect(await within(dialog).findByText("Chọn ít nhất một nhóm test")).toBeInTheDocument();
    expect(criteria.createCriterion).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText("Mã"), "T1");
    await userEvent.type(within(dialog).getByLabelText("Tên"), "Chạy đúng");
    await pick(dialog, "Chuẩn đầu ra", "CĐR1");
    await pick(dialog, "Nhóm test", `${group.name} (ẩn)`);
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    await waitFor(() => expect(criteria.createCriterion).toHaveBeenCalledTimes(1));
    expect(vi.mocked(criteria.createCriterion).mock.calls[0]).toEqual([
      "a1",
      expect.objectContaining({
        code: "T1",
        evidence: "tests",
        config: { groups: [group.id] },
        levels: [],
        outcomeCodes: ["CĐR1"],
      }),
    ]);
  });

  it("deletes only after the confirmation", async () => {
    vi.mocked(criteria.deleteCriterion).mockResolvedValue();
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Xoá" }));
    expect(await screen.findByText("Xoá tiêu chí R1?")).toBeInTheDocument();
    expect(criteria.deleteCriterion).not.toHaveBeenCalled();
    await userEvent.click(Swal.getConfirmButton() as HTMLElement);
    await waitFor(() => expect(criteria.deleteCriterion).toHaveBeenCalledWith("k1"));
    await waitFor(() => expect(criteria.fetchCriteria).toHaveBeenCalledTimes(2));
  });

  it("does not delete when Enter is pressed again on the question", async () => {
    // SweetAlert focuses only what has a size, and jsdom has no layout.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1);
    renderPage();
    (await screen.findByRole("button", { name: "Xoá" })).focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByText("Xoá tiêu chí R1?");
    await waitFor(() => expect(Swal.getCancelButton()).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(Swal.getPopup()).toHaveClass("swal2-hide"));
    expect(criteria.deleteCriterion).not.toHaveBeenCalled();
  });

  it("explains a failed load and retries", async () => {
    vi.mocked(criteria.fetchCriteria).mockRejectedValueOnce(axiosError(503, {}));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("R1")).toBeInTheDocument();
  });
});
