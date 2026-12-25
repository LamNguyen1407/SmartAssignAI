import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssignmentOutcomesView, CourseDetail } from "@/interface/outcome.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import * as service from "@/services/outcome.service";
import { axiosError } from "@/test/axios-error";
import { AssignmentOutcomesForm } from "./AssignmentOutcomesForm";
import { CourseOutcomesForm } from "./CourseOutcomesForm";

vi.mock("@/services/outcome.service");

const view: AssignmentOutcomesView = {
  assignmentId: "a1",
  outcomes: [{ code: "CĐR1", description: "Phân rã hàm", courseOutcomeCodes: ["L.O.1"] }],
  outcomeThreshold: 0.6,
  revision: 3,
  suggestedOutcomes: [
    { code: "CĐR1", description: "Trong đề" },
    { code: "CĐR2", description: "Dùng mảng" },
  ],
};
const course: CourseDetail = {
  _id: "c1",
  name: "Kỹ thuật lập trình",
  outcomes: [{ code: "L.O.1", description: "Viết hàm" }],
};
const conflict = axiosError(409, { statusCode: 409, code: "edit_conflict", message: "RAW" });

beforeEach(() => {
  vi.spyOn(toast, "error").mockReturnValue("t");
  vi.spyOn(toast, "success").mockReturnValue("t");
});
afterEach(() => vi.resetAllMocks());

function renderForm(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const assignmentForm = (v = view) => (
  <AssignmentOutcomesForm assignmentId="a1" view={v} courseOutcomes={course.outcomes ?? []} />
);
const save = () => userEvent.click(screen.getByRole("button", { name: "Lưu" }));
const descriptions = () => screen.getAllByLabelText("Mô tả") as HTMLTextAreaElement[];

describe("AssignmentOutcomesForm", () => {
  it("saves the whole block with the revision it was opened with", async () => {
    vi.mocked(service.putAssignmentOutcomes).mockResolvedValue({ ...view, revision: 4 });
    renderForm(assignmentForm());
    await userEvent.type(descriptions()[0], " rõ ràng");
    await save();
    await waitFor(() => expect(service.putAssignmentOutcomes).toHaveBeenCalledTimes(1));
    expect(service.putAssignmentOutcomes).toHaveBeenCalledWith("a1", {
      outcomes: [
        { code: "CĐR1", description: "Phân rã hàm rõ ràng", courseOutcomeCodes: ["L.O.1"] },
      ],
      outcomeThreshold: 0.6,
      revision: 3,
    });
    // The next save starts from the saved revision.
    await waitFor(() => expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled());
    await save();
    await waitFor(() => expect(service.putAssignmentOutcomes).toHaveBeenCalledTimes(2));
    expect(vi.mocked(service.putAssignmentOutcomes).mock.calls[1][1].revision).toBe(4);
  });

  it.each([
    ["0,7", 0.7],
    ["0.7", 0.7],
    ["0,624", 0.62],
  ])("saves the threshold typed as %s as %d", async (typed, saved) => {
    vi.mocked(service.putAssignmentOutcomes).mockResolvedValue({ ...view, revision: 4 });
    renderForm(assignmentForm());
    const field = screen.getByLabelText("Ngưỡng đạt");
    await userEvent.clear(field);
    await userEvent.type(field, typed);
    await save();
    await waitFor(() => expect(service.putAssignmentOutcomes).toHaveBeenCalledTimes(1));
    expect(vi.mocked(service.putAssignmentOutcomes).mock.calls[0][1].outcomeThreshold).toBe(saved);
  });

  it("keeps the typed text on a conflict and loads the new version only when asked", async () => {
    vi.mocked(service.putAssignmentOutcomes).mockRejectedValue(conflict);
    vi.mocked(service.fetchAssignmentOutcomes).mockResolvedValue({
      ...view,
      outcomes: [{ code: "CĐR1", description: "Bản của người khác", courseOutcomeCodes: [] }],
      revision: 9,
    });
    renderForm(assignmentForm());
    await userEvent.type(descriptions()[0], " đang gõ");
    await save();
    expect(await screen.findByText(API_ERROR_MESSAGES.edit_conflict)).toBeInTheDocument();
    expect(descriptions()[0]).toHaveValue("Phân rã hàm đang gõ");
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
    expect(service.putAssignmentOutcomes).toHaveBeenCalledTimes(1);
    expect(service.fetchAssignmentOutcomes).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Tải bản mới" }));
    await waitFor(() => expect(descriptions()[0]).toHaveValue("Bản của người khác"));
    expect(screen.queryByText(API_ERROR_MESSAGES.edit_conflict)).not.toBeInTheDocument();
    await save();
    await waitFor(() => expect(service.putAssignmentOutcomes).toHaveBeenCalledTimes(2));
    expect(vi.mocked(service.putAssignmentOutcomes).mock.calls[1][1].revision).toBe(9);
  });

  it("puts the suggestions of the spec in the form without saving", async () => {
    renderForm(assignmentForm());
    await userEvent.click(screen.getByRole("button", { name: "Dùng gợi ý từ đề" }));
    expect(descriptions().map((d) => d.value)).toEqual(["Phân rã hàm", "Dùng mảng"]);
    expect(service.putAssignmentOutcomes).not.toHaveBeenCalled();
  });

  it("has no suggestion button without suggestions", () => {
    renderForm(assignmentForm({ ...view, suggestedOutcomes: [] }));
    expect(screen.queryByRole("button", { name: "Dùng gợi ý từ đề" })).not.toBeInTheDocument();
  });

  it("does not send a wrong or repeated code", async () => {
    renderForm(assignmentForm());
    await userEvent.click(screen.getByRole("button", { name: "Dùng gợi ý từ đề" }));
    fireEvent.change(screen.getAllByLabelText("Mã")[1], { target: { value: "CĐR1" } });
    await save();
    expect((await screen.findAllByText("Mã này bị trùng")).length).toBeGreaterThan(0);
    fireEvent.change(screen.getAllByLabelText("Mã")[1], { target: { value: "CĐR 2" } });
    await save();
    expect(await screen.findByText(/Mã dài 1–20 ký tự/)).toBeInTheDocument();
    expect(service.putAssignmentOutcomes).not.toHaveBeenCalled();
  });
});

describe("CourseOutcomesForm", () => {
  it("starts at revision 0 and names the outcomes that are in use", async () => {
    vi.mocked(service.updateCourseOutcomes).mockRejectedValue(
      axiosError(409, { statusCode: 409, code: "outcome_in_use", codes: ["L.O.1"], message: "RAW" }),
    );
    renderForm(<CourseOutcomesForm course={course} />);
    await userEvent.click(screen.getByRole("button", { name: "Xoá L.O.1" }));
    await save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain("L.O.1");
    expect(service.updateCourseOutcomes).toHaveBeenCalledWith("c1", { outcomes: [], revision: 0 });
  });

  it("keeps the typed text on a conflict", async () => {
    vi.mocked(service.updateCourseOutcomes).mockRejectedValue(conflict);
    renderForm(<CourseOutcomesForm course={course} />);
    await userEvent.type(descriptions()[0], " đúng");
    await save();
    expect(await screen.findByText(API_ERROR_MESSAGES.edit_conflict)).toBeInTheDocument();
    expect(descriptions()[0]).toHaveValue("Viết hàm đúng");
    expect(service.updateCourseOutcomes).toHaveBeenCalledTimes(1);
  });
});

describe("AssignmentOutcomesForm layout", () => {
  // jsdom has no layout: on a tablet the row must wrap rather than squeeze the description.
  it("keeps room for the description next to the course outcomes", () => {
    renderForm(assignmentForm());
    const item = descriptions()[0].closest(".ant-form-item")!;
    expect(item).toHaveClass("md:min-w-64");
    expect(item.parentElement).toHaveClass("md:flex-wrap");
  });
});
